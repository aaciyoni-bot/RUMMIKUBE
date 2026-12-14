package com.orizis.rummikube;

import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

@CapacitorPlugin(name = "RackGoogle")
public class RackGoogle extends Plugin {
    // The public Google OAuth web client of this Firebase project.
    private static final String CLIENT = "18995082226-c0abu2tjga1p3g124fv414pmv1nguktk.apps.googleusercontent.com";

    @PluginMethod
    public void signIn(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            GetCredentialRequest request = new GetCredentialRequest.Builder()
                .addCredentialOption(new GetSignInWithGoogleOption.Builder(CLIENT).build()).build();
            CredentialManager.create(getActivity()).getCredentialAsync(getActivity(), request, null,
                ContextCompat.getMainExecutor(getContext()), new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override public void onResult(GetCredentialResponse result) {
                        if (!(result.getCredential() instanceof CustomCredential)) {
                            call.reject("Unexpected credential"); return;
                        }
                        try {
                            String token = GoogleIdTokenCredential.createFrom(result.getCredential().getData()).getIdToken();
                            JSObject data = new JSObject(); data.put("idToken", token); call.resolve(data);
                        } catch (Exception error) { call.reject("Invalid Google response"); }
                    }
                    @Override public void onError(GetCredentialException error) {
                        call.reject("Google Sign-In", error instanceof GetCredentialCancellationException ? "cancelled" : "google-unavailable");
                    }
                });
        });
    }
}
