package io.github.luis0henrique.lampada;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before the bridge starts.
        registerPlugin(TuyaLocalPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
