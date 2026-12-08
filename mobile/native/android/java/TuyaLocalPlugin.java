package io.github.luis0henrique.lampada;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * Capacitor plugin exposed to the web UI as "TuyaLocal".
 * Stores the lamp settings on the device and runs Tuya LAN commands off the UI thread.
 * The lamp connection stays open while commands keep coming (for example while dragging
 * the color wheel) and is closed after a few idle seconds.
 */
@CapacitorPlugin(name = "TuyaLocal")
public class TuyaLocalPlugin extends Plugin {

    private static final String PREFS = "tuya_local";
    private static final String KEY_DEVICE_ID = "deviceId";
    private static final String KEY_LOCAL_KEY = "localKey";
    private static final String KEY_IP = "ip";
    private static final String KEY_VERSION = "version";

    private static final long IDLE_CLOSE_MS = 5000;

    // One worker thread: commands reach the lamp in order, and the client is only used here.
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    private TuyaLocalClient client;
    private String clientConfig = "";
    private ScheduledFuture<?> idleClose;

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private JSObject publicConfig() {
        SharedPreferences p = prefs();
        JSObject result = new JSObject();
        result.put("deviceId", p.getString(KEY_DEVICE_ID, ""));
        result.put("ip", p.getString(KEY_IP, ""));
        result.put("version", p.getString(KEY_VERSION, "3.5"));
        result.put("hasKey", !p.getString(KEY_LOCAL_KEY, "").isEmpty());
        return result;
    }

    @PluginMethod
    public void getConfig(PluginCall call) {
        call.resolve(publicConfig());
    }

    @PluginMethod
    public void saveConfig(PluginCall call) {
        String deviceId = call.getString("deviceId", "").trim();
        String ip = call.getString("ip", "").trim();
        String version = call.getString("version", "3.5");
        String localKey = call.getString("localKey", "");

        if (deviceId.isEmpty() || ip.isEmpty()) {
            call.reject("Device ID and IP address are required.", "INVALID_CONFIG");
            return;
        }
        if (!"3.3".equals(version) && !"3.4".equals(version) && !"3.5".equals(version)) {
            call.reject("Unsupported protocol version.", "INVALID_CONFIG");
            return;
        }
        if (localKey != null && !localKey.isEmpty() && localKey.length() != 16) {
            call.reject("The local key must be exactly 16 characters.", "INVALID_CONFIG");
            return;
        }

        SharedPreferences.Editor editor = prefs().edit()
                .putString(KEY_DEVICE_ID, deviceId)
                .putString(KEY_IP, ip)
                .putString(KEY_VERSION, version);
        if (localKey != null && !localKey.isEmpty()) editor.putString(KEY_LOCAL_KEY, localKey);
        editor.commit();
        worker.execute(this::closeClient); // reconnect with the new settings

        call.resolve(publicConfig());
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        if (!isConfigured(call)) return;
        worker.execute(() -> {
            try {
                JSObject result = new JSObject();
                result.put("json", client().queryStatus());
                call.resolve(result);
            } catch (TuyaLocalClient.TuyaException e) {
                call.reject(e.getMessage(), e.code, e);
            } catch (IllegalArgumentException e) {
                call.reject(e.getMessage(), "NOT_CONFIGURED", e);
            } catch (Exception e) {
                call.reject("The lamp could not be reached.", "UNREACHABLE", e);
            } finally {
                scheduleIdleClose();
            }
        });
    }

    @PluginMethod
    public void setDps(PluginCall call) {
        JSObject dps = call.getObject("dps");
        if (dps == null || dps.length() == 0) {
            call.reject("No data points to send.", "INVALID_COMMAND");
            return;
        }
        if (!isConfigured(call)) return;
        String dpsJson = dps.toString();
        worker.execute(() -> {
            try {
                JSObject result = new JSObject();
                result.put("json", client().setDps(dpsJson));
                call.resolve(result);
            } catch (TuyaLocalClient.TuyaException e) {
                call.reject(e.getMessage(), e.code, e);
            } catch (IllegalArgumentException e) {
                call.reject(e.getMessage(), "NOT_CONFIGURED", e);
            } catch (Exception e) {
                call.reject("The lamp could not be reached.", "UNREACHABLE", e);
            } finally {
                scheduleIdleClose();
            }
        });
    }

    private boolean isConfigured(PluginCall call) {
        SharedPreferences p = prefs();
        if (p.getString(KEY_DEVICE_ID, "").isEmpty() || p.getString(KEY_LOCAL_KEY, "").isEmpty()
                || p.getString(KEY_IP, "").isEmpty()) {
            call.reject("Lamp is not configured.", "NOT_CONFIGURED");
            return false;
        }
        return true;
    }

    /** Worker thread only. Reuses the open client unless the settings changed. */
    private TuyaLocalClient client() {
        SharedPreferences p = prefs();
        String deviceId = p.getString(KEY_DEVICE_ID, "");
        String localKey = p.getString(KEY_LOCAL_KEY, "");
        String ip = p.getString(KEY_IP, "");
        String version = p.getString(KEY_VERSION, "3.5");
        String config = deviceId + "|" + localKey + "|" + ip + "|" + version;
        if (client == null || !config.equals(clientConfig)) {
            closeClient();
            client = new TuyaLocalClient(deviceId, localKey, ip, version);
            clientConfig = config;
        }
        return client;
    }

    /** Worker thread only. */
    private void scheduleIdleClose() {
        if (idleClose != null) idleClose.cancel(false);
        idleClose = worker.schedule(this::closeClient, IDLE_CLOSE_MS, TimeUnit.MILLISECONDS);
    }

    /** Worker thread only. */
    private void closeClient() {
        if (client != null) client.close();
    }

    @Override
    protected void handleOnPause() {
        // Free the lamp's connection slot (it accepts only a few) while the app is in the background.
        worker.execute(this::closeClient);
        super.handleOnPause();
    }

    @Override
    protected void handleOnDestroy() {
        worker.execute(this::closeClient);
        worker.shutdown();
        super.handleOnDestroy();
    }
}
