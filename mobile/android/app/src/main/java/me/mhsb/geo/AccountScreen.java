package me.mhsb.geo;

/** Signs in with a password or Google, and shows the Cloud page and the privacy policy links. */
final class AccountScreen {
    private static final String PRIVACY_URL = "https://github.com/michaelhball/bunny-geo/blob/main/PRIVACY.md";
    private final StudyActivity app;
    private final SignInScreen signInScreen;
    // Google's account picker is open, so returning to the app is not a reason to sync.
    boolean signingIn;

    AccountScreen(StudyActivity app) {
        this.app = app;
        signInScreen = new SignInScreen(app);
    }

    void signInPassword(String email, String password) {
        app.keyboardOff();
        app.work(() -> {
            var config = StudySignIn.configuration();
            app.db.authorize(config, StudySignIn.password(config, email, password));
        }, app::restartAccount);
    }
    void signInGoogle() {
        if (app.busy)
            return;
        app.busy = signingIn = true;
        GoogleSignIn.start(app, app::runOnUiThread,
            token -> app.ui(() -> {
                app.busy = signingIn = false;
                app.work(() -> {
                    var config = StudySignIn.configuration();
                    app.db.authorize(config, StudySignIn.google(config, token));
                }, app::restartAccount);
            }),
            error -> app.ui(() -> {
                app.busy = signingIn = false;
                app.message(error);
            }));
    }
    private void openPrivacy(String section) {
        try {
            app.startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW,
                android.net.Uri.parse(PRIVACY_URL + section)));
        } catch (android.content.ActivityNotFoundException e) {
            app.message("Open the privacy policy at " + PRIVACY_URL);
        }
    }
    void addSettingsLinks() {
        if (PhoneStore.hosted()) app.menuRow(app.group("Account"), "Cloud", "", this::cloudSettings);
        app.menuRow(app.group("About"), "Privacy policy", "", () -> openPrivacy(""));
    }
    void cloudSettings() {
        app.resetPanel();
        app.panel.addView(app.label("Cloud", 23, true));
        if (!app.db.studiesAccount()) {
            app.panel.addView(app.label("Your study history is saved on this device. Link an invited account to add these reviews to your cloud history.", 15, false));
            app.button(app.panel, "Link an invited account", signInScreen::open);
        } else {
            app.button(app.panel, "Sign out", () -> app.work(() -> {
                if (app.db.signIn != null) app.db.signIn.close();
                app.db.signIn = null;
            }, app::restartAccount));
        }
        app.button(app.panel, "Request account deletion", () -> openPrivacy("#delete-your-account-and-synced-data"));
        app.button(app.panel, "Back to settings", app.settingsScreen::open);
    }
}
