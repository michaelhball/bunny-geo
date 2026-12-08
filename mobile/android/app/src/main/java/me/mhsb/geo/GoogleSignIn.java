package me.mhsb.geo;

import android.app.Activity;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import java.util.concurrent.Executor;
import java.util.function.Consumer;

final class GoogleSignIn {
    static void start(
        Activity activity, Executor executor, Consumer<String> success, Consumer<String> failure) {
        var request =
            new GetCredentialRequest.Builder()
                .addCredentialOption(new GetSignInWithGoogleOption.Builder(BuildConfig.WEB_CLIENT_ID).build())
                .build();
        CredentialManager.create(activity).getCredentialAsync(activity, request, null, executor,
            new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                public void onResult(GetCredentialResponse response) {
                    var credential = response.getCredential();
                    if (credential instanceof CustomCredential &&
                        GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
                        try {
                            success.accept(GoogleIdTokenCredential.createFrom(credential.getData()).getIdToken());
                            return;
                        } catch (Exception invalidCredential) {
                            failure.accept("Google returned an unreadable credential. Try signing in again.");
                            return;
                        }
                    }
                    failure.accept("Choose your Google account to sign in.");
                }
                public void onError(GetCredentialException error) {
                    // Credential Manager reports a phone without a Google account as no credential.
                    failure.accept(error instanceof NoCredentialException
                        ? "Add a Google account to this phone in Settings, then sign in again."
                        : "Google sign-in did not complete. Try again when connected.");
                }
            });
    }
}
