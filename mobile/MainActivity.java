package com.orizis.rummikube;

import com.getcapacitor.BridgeActivity;
import com.google.android.play.core.appupdate.AppUpdateManager;
import com.google.android.play.core.appupdate.AppUpdateManagerFactory;
import com.google.android.play.core.appupdate.AppUpdateOptions;
import com.google.android.play.core.install.model.AppUpdateType;
import com.google.android.play.core.install.model.UpdateAvailability;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;

public class MainActivity extends BridgeActivity {
    private final ActivityResultLauncher<IntentSenderRequest> updateLauncher =
        registerForActivityResult(new ActivityResultContracts.StartIntentSenderForResult(), result -> {});

    @Override
    public void onCreate(android.os.Bundle state) {
        registerPlugin(RackGoogle.class);
        super.onCreate(state);
    }

    @Override
    public void onResume() {
        super.onResume();
        AppUpdateManager manager = AppUpdateManagerFactory.create(this);
        manager.getAppUpdateInfo().addOnSuccessListener(info -> {
            if (!isFinishing() && !isDestroyed() &&
                    info.updateAvailability() == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS) {
                manager.startUpdateFlowForResult(info, updateLauncher,
                    AppUpdateOptions.newBuilder(AppUpdateType.IMMEDIATE).build());
            }
        });
    }
}
