package me.mhsb.geo;

import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;

/** Identity Platform issues credentials. Only the study API may assign a local account. */
final class StudySignIn {
    static final String PORTAL = "https://bunny-geo-login-mhsb.firebaseapp.com/";
    private static final String PROVIDER = "https://identitytoolkit.googleapis.com/v1/accounts:";
    private static final String REFRESH = "https://securetoken.googleapis.com/v1/token?key=";
    private static final String PROJECT = "mhsb-prod";
    record Configuration(String key, String tenant) {}
    record Tokens(String uid, String id, String refresh, long expires) {}
    private final Configuration config;
    final String account;
    private Tokens tokens;
    private final SavedSignIn vault;
    private volatile boolean closed;
    // Activities and background uploaders in this process share one renewable session.
    private static StudySignIn current;

    StudySignIn(Configuration config, Tokens tokens, String account, SavedSignIn vault) throws IOException {
        if (!validAccount(account) || tokens.uid().isEmpty() || tokens.refresh().isEmpty())
            throw new IOException("Sign in again to open your study account.");
        this.config = config;
        this.tokens = tokens;
        this.account = account;
        this.vault = vault;
    }
    static boolean validAccount(String value) {
        return "owner".equals(value) || (value != null && value.matches("[a-f0-9]{64}"));
    }
    boolean active() {
        return !closed;
    }

    static Configuration configuration() throws Exception {
        JSONObject c = json(PORTAL + "config.json", null);
        if (!PROJECT.equals(c.getString("projectId"))
            || !BuildConfig.API_URL.equals(c.getString("studyOrigin") + "/api/"))
            throw new IOException("The sign-in configuration does not match this app.");
        return new Configuration(c.getString("apiKey"), c.getString("tenantId"));
    }
    static Tokens password(Configuration c, String email, String password) throws Exception {
        return exchange(
            c, "signInWithPassword", new JSONObject().put("email", email).put("password", password));
    }
    static Tokens google(Configuration c, String googleToken) throws Exception {
        return exchange(c, "signInWithIdp",
            new JSONObject()
                .put("requestUri", PORTAL)
                .put("postBody", "providerId=google.com&id_token=" + encode(googleToken)));
    }
    static void sendLink(String email, boolean create) throws Exception {
        Configuration c = configuration();
        JSONObject body = new JSONObject()
                              .put("requestType", create ? "EMAIL_SIGNIN" : "PASSWORD_RESET")
                              .put("email", email)
                              .put("tenantId", c.tenant());
        if (create)
            body.put("continueUrl", PORTAL).put("canHandleCodeInApp", true);
        try {
            json(PROVIDER + "sendOobCode?key=" + encode(c.key()), body);
        } catch (ProviderFailure e) {
            if (!e.code.equals("EMAIL_NOT_FOUND") && !e.code.equals("ADMIN_ONLY_OPERATION"))
                throw e;
        }
    }
    private static Tokens exchange(Configuration c, String method, JSONObject input) throws Exception {
        input.put("returnSecureToken", true).put("tenantId", c.tenant());
        JSONObject r = json(PROVIDER + method + "?key=" + encode(c.key()), input);
        if (!r.has("idToken"))
            throw new IOException("Sign in with the method already linked to this address.");
        return new Tokens(r.getString("localId"), r.getString("idToken"), r.getString("refreshToken"),
            System.currentTimeMillis() + 1000 * r.getLong("expiresIn"));
    }

    synchronized String token() throws IOException {
        if (closed)
            throw new IOException("Sign in to sync your reviews.");
        if (tokens.expires() > System.currentTimeMillis() + 60_000)
            return tokens.id();
        try {
            JSONObject r = send(REFRESH + encode(config.key()), "application/x-www-form-urlencoded",
                "grant_type=refresh_token&refresh_token=" + encode(tokens.refresh()));
            if (!tokens.uid().equals(r.getString("user_id"))) {
                close();
                throw new IOException("The refreshed identity does not match this account.");
            }
            tokens = new Tokens(tokens.uid(), r.getString("id_token"), r.getString("refresh_token"),
                System.currentTimeMillis() + 1000 * r.getLong("expires_in"));
            persist();
            return tokens.id();
        } catch (ProviderFailure e) {
            if (e.code.equals("INVALID_REFRESH_TOKEN") || e.code.equals("TOKEN_EXPIRED")
                || e.code.equals("USER_DISABLED") || e.code.equals("USER_NOT_FOUND")
                || e.code.equals("INVALID_GRANT"))
                close();
            throw e;
        } catch (JSONException e) {
            throw new IOException("Could not renew sign-in.", e);
        }
    }
    void close() {
        synchronized (StudySignIn.class) {
            closed = true;
            if (current == this) {
                current = null;
                vault.clear();
            }
        }
    }
    void activate() throws IOException, JSONException {
        synchronized (StudySignIn.class) {
            vault.save(serialize());
            if (current != null)
                current.closed = true;
            current = this;
        }
    }
    private void persist() throws IOException, JSONException {
        synchronized (StudySignIn.class) {
            if (closed || current != this)
                throw new IOException("This sign-in has ended.");
            vault.save(serialize());
        }
    }
    private String serialize() throws JSONException {
        return new JSONObject()
            .put("key", config.key())
            .put("tenant", config.tenant())
            .put("account", account)
            .put("uid", tokens.uid())
            .put("id", tokens.id())
            .put("refresh", tokens.refresh())
            .put("expires", tokens.expires())
            .toString();
    }
    static synchronized StudySignIn restore(SavedSignIn vault) {
        if (current != null)
            return current;
        String stored = vault.restore();
        if (stored == null)
            return null;
        try {
            JSONObject s = new JSONObject(stored);
            current = new StudySignIn(new Configuration(s.getString("key"), s.getString("tenant")),
                new Tokens(
                    s.getString("uid"), s.getString("id"), s.getString("refresh"), s.getLong("expires")),
                s.getString("account"), vault);
            return current;
        } catch (JSONException | IOException e) {
            return null;
        }
    }

    private static String encode(String s) throws IOException {
        return URLEncoder.encode(s, "UTF-8");
    }
    private static JSONObject json(String url, JSONObject body) throws IOException, JSONException {
        return send(url, "application/json", body == null ? null : body.toString());
    }
    private static JSONObject send(String url, String type, String body) throws IOException, JSONException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(12000);
        c.setReadTimeout(15000);
        try {
            if (body != null) {
                c.setRequestMethod("POST");
                c.setRequestProperty("Content-Type", type);
                c.setDoOutput(true);
                try (var out = c.getOutputStream()) {
                    out.write(body.getBytes(StandardCharsets.UTF_8));
                }
            }
            int status = c.getResponseCode();
            InputStream response = status == 200 ? c.getInputStream() : c.getErrorStream();
            if (response == null)
                throw new IOException("Could not reach sign-in. Please try again.");
            StringBuilder text = new StringBuilder();
            try (var reader = new InputStreamReader(response, StandardCharsets.UTF_8)) {
                char[] buf = new char[2048];
                for (int n; (n = reader.read(buf)) != -1;) text.append(buf, 0, n);
            }
            if (status != 200) {
                JSONObject error;
                try {
                    error = new JSONObject(text.toString()).optJSONObject("error");
                } catch (JSONException e) {
                    error = null;
                }
                throw new ProviderFailure(error == null ? "" : error.optString("message").split(" : ", 2)[0]);
            }
            return new JSONObject(text.toString());
        } finally {
            c.disconnect();
        }
    }
    private static final class ProviderFailure extends IOException {
        final String code;
        ProviderFailure(String code) {
            super(switch (code) {
                case "INVALID_LOGIN_CREDENTIALS", "INVALID_PASSWORD", "EMAIL_NOT_FOUND" ->
                    "Check your email and password.";
                case "TOO_MANY_ATTEMPTS_TRY_LATER" -> "Too many attempts. Try again later.";
                case "ADMIN_ONLY_OPERATION", "USER_DISABLED" -> "Use an invited account to sign in.";
                case "INVALID_EMAIL" -> "Enter a valid email address.";
                default -> "Sign-in could not finish. Please try again.";
            });
            this.code = code;
        }
    }
}
