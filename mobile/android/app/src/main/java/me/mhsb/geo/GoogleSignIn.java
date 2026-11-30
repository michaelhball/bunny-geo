package me.mhsb.geo;

import android.app.Activity;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialException;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GetGoogleIdOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import java.util.concurrent.Executor;
import java.util.function.Consumer;

final class GoogleSignIn {
    static void start(Activity activity, Executor executor, boolean returningAccount, Consumer<String> success, Consumer<String> failure) {
        var builder = new GetCredentialRequest.Builder();
        if (returningAccount) {
            builder.setPreferImmediatelyAvailableCredentials(true);
            builder.addCredentialOption(new GetGoogleIdOption.Builder()
                .setServerClientId(BuildConfig.WEB_CLIENT_ID)
                .setFilterByAuthorizedAccounts(true).setAutoSelectEnabled(true).build());
        } else {
            builder.addCredentialOption(new GetSignInWithGoogleOption.Builder(BuildConfig.WEB_CLIENT_ID).build());
        }
        var request = builder.build();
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
                    failure.accept("Google sign-in did not complete. Try again when connected.");
                }
            });
    }
}
