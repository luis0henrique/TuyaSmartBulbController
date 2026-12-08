package io.github.luis0henrique.lampada;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Capacitor plugin exposed to the web UI as "TuyaLocal".
 * Stores the lamp settings on the device and runs Tuya LAN commands off the UI thread.
 */
@CapacitorPlugin(name = "TuyaLocal")
public class TuyaLocalPlugin extends Plugin {

    private static final String PREFS = "tuya_local";
    private static final String KEY_DEVICE_ID = "deviceId";
    private static final String KEY_LOCAL_KEY = "localKey";
    private static final String KEY_IP = "ip";
    private static final String KEY_VERSION = "version";

    // One worker so commands reach the lamp in the order they were sent.
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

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
        editor.apply();

        call.resolve(publicConfig());
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        TuyaLocalClient client = clientOrReject(call);
        if (client == null) return;
        worker.execute(() -> {
            try {
                JSObject result = new JSObject();
                result.put("json", client.queryStatus());
                call.resolve(result);
            } catch (TuyaLocalClient.TuyaException e) {
                call.reject(e.getMessage(), e.code, e);
            } catch (Exception e) {
                call.reject("The lamp could not be reached.", "UNREACHABLE", e);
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
        TuyaLocalClient client = clientOrReject(call);
        if (client == null) return;
        String dpsJson = dps.toString();
        worker.execute(() -> {
            try {
                JSObject result = new JSObject();
                result.put("json", client.setDps(dpsJson));
                call.resolve(result);
            } catch (TuyaLocalClient.TuyaException e) {
                call.reject(e.getMessage(), e.code, e);
            } catch (Exception e) {
                call.reject("The lamp could not be reached.", "UNREACHABLE", e);
            }
        });
    }

    private TuyaLocalClient clientOrReject(PluginCall call) {
        SharedPreferences p = prefs();
        String deviceId = p.getString(KEY_DEVICE_ID, "");
        String localKey = p.getString(KEY_LOCAL_KEY, "");
        String ip = p.getString(KEY_IP, "");
        String version = p.getString(KEY_VERSION, "3.5");
        if (deviceId.isEmpty() || localKey.isEmpty() || ip.isEmpty()) {
            call.reject("Lamp is not configured.", "NOT_CONFIGURED");
            return null;
        }
        try {
            return new TuyaLocalClient(deviceId, localKey, ip, version);
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage(), "NOT_CONFIGURED");
            return null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdownNow();
        super.handleOnDestroy();
    }
}
