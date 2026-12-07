package me.mhsb.geo;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Sends the phone store's requests to the server, as the account the store has signed in. */
final class ServerClient {
    private final PhoneStore store;
    private final String apiUrl;
    private final boolean requireAccount;

    ServerClient(PhoneStore store, String apiUrl, boolean requireAccount) {
        this.store = store;
        this.apiUrl = apiUrl;
        this.requireAccount = requireAccount;
    }

    HttpURLConnection connect(String route, String method, JSONObject body, String expectedAccount, StudySignIn login) throws IOException {
        if (!requireAccount)
            return connection(route, method, body, null, null);
        if (login == null || !login.active())
            throw new IOException("Sign in to sync with bunnygeo.");
        if (expectedAccount != null && !expectedAccount.isEmpty() && !expectedAccount.equals(login.account))
            throw new IOException("These saved reviews belong to another account.");
        return connection(route, method, body, login.token(), login.account);
    }
    HttpURLConnection connection(
        String route, String method, JSONObject body, String token, String account) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(apiUrl + route).openConnection();
        if (token != null)
            c.setRequestProperty("Authorization", "Bearer " + token);
        if (account != null)
            c.setRequestProperty("X-Bunny-Geo-Account", account);
        c.setRequestProperty("Accept", "application/json");
        c.setConnectTimeout(requireAccount ? 15000 : 3500);
        c.setReadTimeout(20000);
        c.setInstanceFollowRedirects(false);
        if (body != null) {
            c.setRequestMethod(method);
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            try (OutputStream out = c.getOutputStream()) {
                out.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
        }
        return c;
    }
    // The server answers every error with whether sending the same request again can
    // succeed. An answer without that field, such as a gateway's page, is judged by status.
    static boolean requestFault(int status) {
        return status == 400 || status == 404 || status == 405 || status == 413 || status == 415;
    }
    static final class ServerError extends IOException {
        final int status;
        final boolean retry;
        ServerError(int status, String message, boolean retry) {
            super(message);
            this.status = status;
            this.retry = retry;
        }
    }
    private static JSONObject errorReply(String text) {
        try {
            return new JSONObject(text);
        } catch (JSONException e) {
            return new JSONObject();
        }
    }
    JSONObject request(String route, String method, JSONObject body, String expectedAccount) throws IOException, JSONException {
        StudySignIn login = store.signIn;
        HttpURLConnection c = connect(route, method, body, expectedAccount, login);
        try {
            int status = c.getResponseCode();
            if (status != 200) {
                InputStream error = c.getErrorStream();
                JSONObject reply = errorReply(error == null ? "" : PhoneStore.read(error));
                // Only the sign-in gate, or the server refusing the identity itself, ends the
                // sign-in. Any other refusal keeps it.
                if (requireAccount && (status == 401 || status == 403)
                        && (c.getHeaderField("X-Goog-IAP-Generated-Response") != null
                            || "rejected".equals(reply.optString("signIn")))) {
                    login.close();
                    throw new IOException("Sign in again with your invited account.");
                }
                throw new ServerError(status, reply.optString("error", "Request failed"), reply.has("retry")
                    ? reply.optBoolean("retry") : !requestFault(status));
            }
            String account = c.getHeaderField("X-Bunny-Geo-Account");
            String response = PhoneStore.read(c.getInputStream());
            if (requireAccount && (login != store.signIn || !login.active() || !login.account.equals(account)))
                throw new IOException("The signed-in account does not match these saved reviews.");
            if (response.startsWith("[")) return new JSONObject().put("items", new JSONArray(response));
            JSONObject json = new JSONObject(response);
            if (expectedAccount != null)
                json.put("authenticatedAccount", requireAccount ? account : "local");
            return json;
        } finally {
            c.disconnect();
        }
    }
}
