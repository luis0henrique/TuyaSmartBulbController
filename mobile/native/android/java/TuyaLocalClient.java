package io.github.luis0henrique.lampada;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.zip.CRC32;

import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Minimal Tuya local (LAN) protocol client for protocol versions 3.3, 3.4 and 3.5.
 *
 * It talks directly to the device on TCP port 6668 using the device's local key,
 * so no Tuya cloud or intermediate server is involved.
 *
 * The connection (and, for 3.4/3.5, the negotiated session key) is kept open between
 * calls so rapid commands, such as dragging a color wheel, don't pay for a new
 * handshake each time. Call {@link #close()} when idle. Not thread-safe: use one thread.
 *
 * This class has no Android dependencies so it can be unit-tested on a plain JVM.
 * JSON is passed in and out as strings; parsing is left to the caller.
 */
public final class TuyaLocalClient {

    public static final int PORT = 6668;

    // Command types
    static final int SESS_KEY_NEG_START = 3;
    static final int SESS_KEY_NEG_RESP = 4;
    static final int SESS_KEY_NEG_FINISH = 5;
    static final int CONTROL = 7;
    static final int STATUS = 8;
    static final int HEART_BEAT = 9;
    static final int DP_QUERY = 10;
    static final int CONTROL_NEW = 13;
    static final int DP_QUERY_NEW = 16;

    private static final int PREFIX_55AA = 0x000055AA;
    private static final int SUFFIX_55AA = 0x0000AA55;
    private static final int PREFIX_6699 = 0x00006699;
    private static final int SUFFIX_6699 = 0x00009966;

    /** Commands that are sent without the "3.x" + 12 zero bytes version header. */
    private static final int[] NO_HEADER_CMDS = {
        DP_QUERY, DP_QUERY_NEW, 18, HEART_BEAT, SESS_KEY_NEG_START, SESS_KEY_NEG_RESP, SESS_KEY_NEG_FINISH, 64
    };

    /** A decoded frame received from the device. */
    public static final class Frame {
        public final int seqno;
        public final int cmd;
        public final int retcode;
        public final byte[] payload;

        Frame(int seqno, int cmd, int retcode, byte[] payload) {
            this.seqno = seqno;
            this.cmd = cmd;
            this.retcode = retcode;
            this.payload = payload;
        }
    }

    public static class TuyaException extends IOException {
        public final String code;

        public TuyaException(String code, String message) {
            super(message);
            this.code = code;
        }

        public TuyaException(String code, String message, Throwable cause) {
            super(message, cause);
            this.code = code;
        }
    }

    private final String deviceId;
    private final byte[] realKey;
    private final String host;
    private final int port;
    private final String version;
    private final int connectTimeoutMs;
    private final int readTimeoutMs;
    private final SecureRandom random = new SecureRandom();

    private Socket socket;
    private DataInputStream in;
    private OutputStream out;
    private byte[] sessionKey;
    private int seqno = 1;

    public TuyaLocalClient(String deviceId, String localKey, String host, String version) {
        this(deviceId, localKey, host, PORT, version, 4000, 3000);
    }

    public TuyaLocalClient(String deviceId, String localKey, String host, int port, String version,
                           int connectTimeoutMs, int readTimeoutMs) {
        if (deviceId == null || deviceId.isEmpty()) throw new IllegalArgumentException("Device ID is required");
        if (host == null || host.isEmpty()) throw new IllegalArgumentException("Device IP is required");
        if (localKey == null || localKey.getBytes(StandardCharsets.UTF_8).length != 16) {
            throw new IllegalArgumentException("Local key must be exactly 16 characters");
        }
        if (!"3.3".equals(version) && !"3.4".equals(version) && !"3.5".equals(version)) {
            throw new IllegalArgumentException("Unsupported protocol version: " + version);
        }
        this.deviceId = deviceId;
        this.realKey = localKey.getBytes(StandardCharsets.UTF_8);
        this.host = host;
        this.port = port;
        this.version = version;
        this.connectTimeoutMs = connectTimeoutMs;
        this.readTimeoutMs = readTimeoutMs;
    }

    // ---------------------------------------------------------------------
    // Public API
    // ---------------------------------------------------------------------

    /** Reads the device status. Returns the decoded JSON payload (contains "dps"). */
    public String queryStatus() throws IOException {
        return withConnection(this::doQueryStatus);
    }

    private String doQueryStatus() throws IOException {
        drainPending();
        if (isV34Plus()) {
            send(DP_QUERY_NEW, "{}".getBytes(StandardCharsets.UTF_8));
        } else {
            String t = String.valueOf(System.currentTimeMillis() / 1000);
            String json = "{\"gwId\":" + q(deviceId) + ",\"devId\":" + q(deviceId)
                    + ",\"uid\":" + q(deviceId) + ",\"t\":" + q(t) + "}";
            send(DP_QUERY, json.getBytes(StandardCharsets.UTF_8));
        }
        long deadline = System.currentTimeMillis() + readTimeoutMs;
        while (System.currentTimeMillis() < deadline) {
            Frame frame = receive(deadline);
            if (frame == null) break;
            // Ignore status pushes left over from earlier commands.
            if (frame.cmd != DP_QUERY && frame.cmd != DP_QUERY_NEW) continue;
            String json = decodePayload(frame);
            if (json != null && json.contains("\"dps\"")) return json;
        }
        throw new TuyaException("NO_RESPONSE", "The lamp did not return its status.");
    }

    /**
     * Sets one or more data points.
     *
     * @param dpsJson JSON object of data points, for example {"20":true,"22":800}
     * @return the status JSON the device pushed back, or "{}" if it only acknowledged
     */
    public String setDps(String dpsJson) throws IOException {
        return withConnection(() -> doSetDps(dpsJson));
    }

    private String doSetDps(String dpsJson) throws IOException {
        drainPending();
        if (isV34Plus()) {
            long t = System.currentTimeMillis() / 1000;
            String json = "{\"protocol\":5,\"t\":" + t + ",\"data\":{\"dps\":" + dpsJson + "}}";
            send(CONTROL_NEW, json.getBytes(StandardCharsets.UTF_8));
        } else {
            String t = String.valueOf(System.currentTimeMillis() / 1000);
            String json = "{\"devId\":" + q(deviceId) + ",\"uid\":" + q(deviceId)
                    + ",\"t\":" + q(t) + ",\"dps\":" + dpsJson + "}";
            send(CONTROL, json.getBytes(StandardCharsets.UTF_8));
        }
        // Return as soon as the lamp acknowledges, so live controls stay responsive.
        // The status push that usually follows is skipped by the next call.
        long deadline = System.currentTimeMillis() + readTimeoutMs;
        while (System.currentTimeMillis() < deadline) {
            Frame frame = receive(deadline);
            if (frame == null) break;
            if (frame.cmd == CONTROL || frame.cmd == CONTROL_NEW) {
                String json = decodePayload(frame);
                return json != null && json.contains("\"dps\"") ? json : "{}";
            }
            if (frame.cmd == STATUS) {
                // Some firmware skips the ack and only pushes the new state. Accept it only
                // if it reports exactly what we sent, not a late push from an earlier command.
                String json = decodePayload(frame);
                if (json != null && reportsAll(json, dpsJson)) return json;
            }
        }
        throw new TuyaException("NO_RESPONSE", "The lamp did not confirm the command.");
    }

    /**
     * True when the status JSON contains every "key":value pair of the flat dps object we sent.
     * The dps we send are simple (strings without commas, numbers, booleans).
     */
    static boolean reportsAll(String statusJson, String dpsJson) {
        String status = statusJson.replaceAll("\\s", "");
        String body = dpsJson.trim();
        if (body.startsWith("{")) body = body.substring(1);
        if (body.endsWith("}")) body = body.substring(0, body.length() - 1);
        if (body.isEmpty()) return false;
        for (String pair : body.split(",")) {
            if (!status.contains(pair.replaceAll("\\s", ""))) return false;
        }
        return true;
    }

    // ---------------------------------------------------------------------
    // Connection and session key negotiation
    // ---------------------------------------------------------------------

    private boolean isV34Plus() {
        return "3.4".equals(version) || "3.5".equals(version);
    }

    private boolean isV35() {
        return "3.5".equals(version);
    }

    private interface Operation {
        String run() throws IOException;
    }

    /** Runs an operation on the open connection, reconnecting once if a reused one went stale. */
    private String withConnection(Operation op) throws IOException {
        boolean reused = isConnected();
        if (!reused) connect();
        try {
            return op.run();
        } catch (TuyaException e) {
            close();
            if (!reused || "BAD_KEY".equals(e.code) || "UNSUPPORTED".equals(e.code)) throw e;
        } catch (IOException e) {
            close();
            if (!reused) throw e;
        }
        // The lamp probably dropped the idle connection: start a fresh session and retry once.
        connect();
        try {
            return op.run();
        } catch (IOException e) {
            close();
            throw e;
        }
    }

    /** Discards messages that arrived since the last call (for example status pushes). */
    private void drainPending() throws IOException {
        while (in.available() > 0) {
            if (receive(System.currentTimeMillis() + 300) == null) break;
        }
    }

    public boolean isConnected() {
        return socket != null && socket.isConnected() && !socket.isClosed();
    }

    private void connect() throws IOException {
        close();
        sessionKey = realKey;
        seqno = 1;
        Socket s = new Socket();
        try {
            s.setTcpNoDelay(true);
            s.connect(new InetSocketAddress(host, port), connectTimeoutMs);
        } catch (IOException e) {
            try { s.close(); } catch (IOException ignored) { }
            throw new TuyaException("UNREACHABLE", "Could not connect to " + host + ":" + port, e);
        }
        socket = s;
        in = new DataInputStream(s.getInputStream());
        out = s.getOutputStream();
        if (isV34Plus()) {
            try {
                negotiateSessionKey();
            } catch (IOException e) {
                close();
                throw e;
            }
        }
    }

    /** Closes the connection. The next call reconnects automatically. */
    public void close() {
        if (socket != null) {
            try { socket.close(); } catch (IOException ignored) { }
        }
        socket = null;
        in = null;
        out = null;
    }

    private void negotiateSessionKey() throws IOException {
        byte[] localNonce = new byte[16];
        random.nextBytes(localNonce);
        sessionKey = realKey;

        send(SESS_KEY_NEG_START, localNonce);
        long deadline = System.currentTimeMillis() + readTimeoutMs;
        Frame resp = null;
        while (System.currentTimeMillis() < deadline) {
            Frame f = receive(deadline);
            if (f == null) break;
            if (f.cmd == SESS_KEY_NEG_RESP) { resp = f; break; }
        }
        if (resp == null) {
            throw new TuyaException("HANDSHAKE_FAILED", "The lamp did not answer the session key request. Check the protocol version.");
        }

        byte[] payload = resp.payload;
        try {
            if (!isV35()) payload = aesEcbDecrypt(realKey, payload);
        } catch (GeneralSecurityException e) {
            throw new TuyaException("BAD_KEY", "Could not decrypt the handshake. Check the local key.", e);
        }
        if (payload.length < 48) {
            throw new TuyaException("HANDSHAKE_FAILED", "Handshake response too short.");
        }
        byte[] remoteNonce = Arrays.copyOfRange(payload, 0, 16);
        byte[] expected = hmacSha256(realKey, localNonce);
        if (!MessageDigest.isEqual(expected, Arrays.copyOfRange(payload, 16, 48))) {
            throw new TuyaException("BAD_KEY", "Handshake check failed. Check the local key.");
        }

        send(SESS_KEY_NEG_FINISH, hmacSha256(realKey, remoteNonce));

        byte[] xor = new byte[16];
        for (int i = 0; i < 16; i++) xor[i] = (byte) (localNonce[i] ^ remoteNonce[i]);
        try {
            if (isV35()) {
                byte[] iv = Arrays.copyOfRange(localNonce, 0, 12);
                byte[] enc = aesGcmEncrypt(realKey, iv, xor, null); // ciphertext || tag
                sessionKey = Arrays.copyOfRange(enc, 0, 16);
            } else {
                sessionKey = aesEcbEncryptNoPad(realKey, xor);
            }
        } catch (GeneralSecurityException e) {
            throw new TuyaException("CRYPTO", "Could not derive the session key.", e);
        }
    }

    // ---------------------------------------------------------------------
    // Encoding
    // ---------------------------------------------------------------------

    private byte[] versionHeader() {
        byte[] h = new byte[15];
        byte[] v = version.getBytes(StandardCharsets.US_ASCII);
        System.arraycopy(v, 0, h, 0, 3);
        return h;
    }

    private static boolean needsVersionHeader(int cmd) {
        for (int c : NO_HEADER_CMDS) if (c == cmd) return false;
        return true;
    }

    private void send(int cmd, byte[] payload) throws IOException {
        byte[] frame;
        try {
            frame = encode(cmd, payload);
        } catch (GeneralSecurityException e) {
            throw new TuyaException("CRYPTO", "Could not encrypt the command.", e);
        }
        out.write(frame);
        out.flush();
    }

    byte[] encode(int cmd, byte[] payload) throws GeneralSecurityException {
        int seq = seqno++;
        if (isV35()) {
            byte[] raw = needsVersionHeader(cmd) ? concat(versionHeader(), payload) : payload;
            byte[] iv = new byte[12];
            random.nextBytes(iv);
            int length = 12 + raw.length + 16; // iv + ciphertext + tag
            ByteBuffer header = ByteBuffer.allocate(18);
            header.putInt(PREFIX_6699).putShort((short) 0).putInt(seq).putInt(cmd).putInt(length);
            byte[] headerBytes = header.array();
            byte[] aad = Arrays.copyOfRange(headerBytes, 4, 18);
            byte[] enc = aesGcmEncrypt(sessionKey, iv, raw, aad);
            ByteBuffer buf = ByteBuffer.allocate(18 + 12 + enc.length + 4);
            buf.put(headerBytes).put(iv).put(enc).putInt(SUFFIX_6699);
            return buf.array();
        }

        byte[] body;
        if (isV34Plus()) {
            byte[] raw = needsVersionHeader(cmd) ? concat(versionHeader(), payload) : payload;
            body = aesEcbEncrypt(sessionKey, raw);
        } else {
            byte[] enc = aesEcbEncrypt(realKey, payload);
            body = needsVersionHeader(cmd) ? concat(versionHeader(), enc) : enc;
        }
        int trailer = isV34Plus() ? 32 + 4 : 4 + 4;
        ByteBuffer buf = ByteBuffer.allocate(16 + body.length + trailer);
        buf.putInt(PREFIX_55AA).putInt(seq).putInt(cmd).putInt(body.length + trailer);
        buf.put(body);
        byte[] signed = Arrays.copyOf(buf.array(), 16 + body.length);
        if (isV34Plus()) {
            buf.put(hmacSha256(sessionKey, signed));
        } else {
            CRC32 crc = new CRC32();
            crc.update(signed);
            buf.putInt((int) crc.getValue());
        }
        buf.putInt(SUFFIX_55AA);
        return buf.array();
    }

    // ---------------------------------------------------------------------
    // Decoding
    // ---------------------------------------------------------------------

    /** Reads one frame, or returns null when the deadline passes. */
    private Frame receive(long deadline) throws IOException {
        int remaining = (int) (deadline - System.currentTimeMillis());
        if (remaining <= 0) return null;
        socket.setSoTimeout(remaining);
        try {
            return readFrame(in);
        } catch (SocketTimeoutException e) {
            return null;
        } catch (EOFException e) {
            throw new TuyaException("DISCONNECTED", "The lamp closed the connection. Check the local key and protocol version.", e);
        }
    }

    Frame readFrame(InputStream stream) throws IOException {
        DataInputStream din = stream instanceof DataInputStream ? (DataInputStream) stream : new DataInputStream(stream);
        // Scan for a known prefix.
        int window = din.readInt();
        while (window != PREFIX_55AA && window != PREFIX_6699) {
            window = (window << 8) | din.readUnsignedByte();
        }
        try {
            if (window == PREFIX_6699) return readFrame6699(din);
            return readFrame55AA(din);
        } catch (GeneralSecurityException e) {
            throw new TuyaException("BAD_KEY", "Could not decrypt a message from the lamp. Check the local key.", e);
        }
    }

    private Frame readFrame55AA(DataInputStream din) throws IOException, GeneralSecurityException {
        int seq = din.readInt();
        int cmd = din.readInt();
        int length = din.readInt();
        if (length < 8 || length > 0x10000) throw new TuyaException("BAD_FRAME", "Invalid frame length " + length);
        byte[] rest = new byte[length];
        din.readFully(rest);

        int trailer = isV34Plus() ? 36 : 8;
        if (length < trailer) throw new TuyaException("BAD_FRAME", "Frame too short");
        byte[] body = Arrays.copyOfRange(rest, 0, length - trailer);

        // Verify integrity.
        ByteBuffer header = ByteBuffer.allocate(16);
        header.putInt(PREFIX_55AA).putInt(seq).putInt(cmd).putInt(length);
        byte[] signed = concat(header.array(), body);
        if (isV34Plus()) {
            byte[] mac = Arrays.copyOfRange(rest, length - 36, length - 4);
            byte[] key = cmd == SESS_KEY_NEG_RESP ? realKey : sessionKey;
            if (!MessageDigest.isEqual(mac, hmacSha256(key, signed))) {
                throw new TuyaException("BAD_KEY", "Message signature mismatch. Check the local key.");
            }
        } else {
            CRC32 crc = new CRC32();
            crc.update(signed);
            int got = ByteBuffer.wrap(rest, length - 8, 4).getInt();
            if (got != (int) crc.getValue()) throw new TuyaException("BAD_FRAME", "CRC mismatch");
        }

        // Device-to-client frames carry a 4-byte return code before the data.
        int retcode = 0;
        if (body.length >= 4 && (body[0] == 0 && body[1] == 0 && body[2] == 0)) {
            retcode = ByteBuffer.wrap(body, 0, 4).getInt();
            body = Arrays.copyOfRange(body, 4, body.length);
        }
        return new Frame(seq, cmd, retcode, body);
    }

    private Frame readFrame6699(DataInputStream din) throws IOException, GeneralSecurityException {
        short reserved = din.readShort();
        int seq = din.readInt();
        int cmd = din.readInt();
        int length = din.readInt();
        if (length < 28 || length > 0x10000) throw new TuyaException("BAD_FRAME", "Invalid frame length " + length);
        byte[] rest = new byte[length + 4]; // + suffix
        din.readFully(rest);

        ByteBuffer header = ByteBuffer.allocate(14);
        header.putShort(reserved).putInt(seq).putInt(cmd).putInt(length);
        byte[] aad = header.array();
        byte[] iv = Arrays.copyOfRange(rest, 0, 12);
        byte[] encAndTag = Arrays.copyOfRange(rest, 12, length);
        byte[] key = cmd == SESS_KEY_NEG_RESP ? realKey : sessionKey;
        byte[] raw = aesGcmDecrypt(key, iv, encAndTag, aad);

        int retcode = 0;
        if (raw.length >= 4) {
            retcode = ByteBuffer.wrap(raw, 0, 4).getInt();
            raw = Arrays.copyOfRange(raw, 4, raw.length);
        }
        return new Frame(seq, cmd, retcode, raw);
    }

    /** Turns a frame payload into a JSON string, or null when it carries no JSON. */
    String decodePayload(Frame frame) throws IOException {
        byte[] p = frame.payload;
        if (p == null || p.length == 0) return null;
        try {
            if ("3.4".equals(version)) p = aesEcbDecrypt(sessionKey, p);
            if (startsWithVersion(p)) p = Arrays.copyOfRange(p, 15, p.length);
            if ("3.3".equals(version) && p.length > 0 && p[0] != '{') p = aesEcbDecrypt(realKey, p);
        } catch (GeneralSecurityException e) {
            throw new TuyaException("BAD_KEY", "Could not decrypt the lamp's reply. Check the local key.", e);
        }
        if (p.length == 0 || p[0] != '{') return null;
        String json = new String(p, StandardCharsets.UTF_8).trim();
        if (json.contains("data unvalid")) {
            throw new TuyaException("UNSUPPORTED", "The lamp rejected the request (data unvalid).");
        }
        return json;
    }

    private static boolean startsWithVersion(byte[] p) {
        return p.length >= 3 && p[0] == '3' && p[1] == '.' && p[2] >= '1' && p[2] <= '5';
    }

    // ---------------------------------------------------------------------
    // Crypto helpers
    // ---------------------------------------------------------------------

    static byte[] aesEcbEncrypt(byte[] key, byte[] data) throws GeneralSecurityException {
        Cipher c = Cipher.getInstance("AES/ECB/PKCS5Padding");
        c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"));
        return c.doFinal(data);
    }

    static byte[] aesEcbEncryptNoPad(byte[] key, byte[] data) throws GeneralSecurityException {
        Cipher c = Cipher.getInstance("AES/ECB/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"));
        return c.doFinal(data);
    }

    static byte[] aesEcbDecrypt(byte[] key, byte[] data) throws GeneralSecurityException {
        if (data.length == 0 || data.length % 16 != 0) throw new GeneralSecurityException("Invalid block length");
        Cipher c = Cipher.getInstance("AES/ECB/NoPadding");
        c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"));
        byte[] raw = c.doFinal(data);
        int pad = raw[raw.length - 1] & 0xFF;
        if (pad < 1 || pad > 16) throw new GeneralSecurityException("Invalid padding");
        return Arrays.copyOf(raw, raw.length - pad);
    }

    static byte[] aesGcmEncrypt(byte[] key, byte[] iv, byte[] data, byte[] aad) throws GeneralSecurityException {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
        if (aad != null) c.updateAAD(aad);
        return c.doFinal(data);
    }

    static byte[] aesGcmDecrypt(byte[] key, byte[] iv, byte[] dataAndTag, byte[] aad) throws GeneralSecurityException {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
        if (aad != null) c.updateAAD(aad);
        return c.doFinal(dataAndTag);
    }

    static byte[] hmacSha256(byte[] key, byte[] data) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(data);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private static byte[] concat(byte[] a, byte[] b) {
        ByteArrayOutputStream o = new ByteArrayOutputStream(a.length + b.length);
        o.write(a, 0, a.length);
        o.write(b, 0, b.length);
        return o.toByteArray();
    }

    private static String q(String s) {
        StringBuilder sb = new StringBuilder("\"");
        for (char ch : s.toCharArray()) {
            if (ch == '"' || ch == '\\') sb.append('\\');
            sb.append(ch);
        }
        return sb.append('"').toString();
    }
}
