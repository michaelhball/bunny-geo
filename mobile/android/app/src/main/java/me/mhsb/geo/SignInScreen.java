package me.mhsb.geo;

import android.os.Build;
import android.text.InputType;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;

/** All study and sign-in controls are native. Email setup links open the shared hosted form. */
final class SignInScreen {
    private final StudyActivity app;
    private LinearLayout form;
    private String address = "";

    SignInScreen(StudyActivity app) {
        this.app = app;
    }

    void open() {
        if (form == null || form.getParent() == null)
            show("login");
    }
    private void show(String mode) {
        app.resetPanel();
        form = app.column();
        app.panel.addView(form);
        boolean login = mode.equals("login"), create = mode.equals("create");
        String title = login ? "Sign in" : create ? "Create a password" : "Reset your password";
        form.addView(app.label(title, 24, true));
        if (login) {
            app.button(form, "Continue with Google", app.account::signInGoogle);
            form.addView(app.label("or", 14, false));
        }
        EditText email = app.field("Email");
        email.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        email.setText(address);
        form.addView(email);
        EditText password = app.field("Password");
        if (login) {
            password.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
            password.setSaveEnabled(false);
            if (Build.VERSION.SDK_INT >= 26) {
                email.setAutofillHints(View.AUTOFILL_HINT_USERNAME);
                password.setAutofillHints(View.AUTOFILL_HINT_PASSWORD);
            }
            form.addView(password);
        }
        Runnable submit = () -> {
            address = email.getText().toString().trim();
            if (!android.util.Patterns.EMAIL_ADDRESS.matcher(address).matches()) {
                email.setError("Enter your email address.");
                return;
            }
            if (login) {
                if (password.length() == 0) {
                    password.setError("Enter your password.");
                    return;
                }
                app.account.signInPassword(address, password.getText().toString());
            } else {
                app.keyboardOff();
                app.work(() -> StudySignIn.sendLink(address, create), () -> {
                    app.resetPanel();
                    form = app.column();
                    app.panel.addView(form);
                    form.addView(app.label("Check your email", 24, true));
                    form.addView(app.label("Open the link to " + (create ? "choose" : "reset")
                            + " your password, then sign in here.",
                        16, false));
                    app.button(form, "Back to sign in", () -> show("login"));
                });
            }
        };
        var confirm = app.button(form,
            login        ? title
                : create ? "Send setup link"
                         : "Send reset link",
            submit);
        app.primary(confirm);
        (login ? password : email).setOnEditorActionListener((v, action, event) -> {
            if (action != android.view.inputmethod.EditorInfo.IME_ACTION_DONE)
                return false;
            confirm.performClick();
            return true;
        });
        if (login) {
            app.button(form, "Create a password", () -> {
                address = email.getText().toString();
                show("create");
            });
            app.button(form, "Forgot password?", () -> {
                address = email.getText().toString();
                show("recover");
            });
            app.button(form, "Back to Cloud", app.account::cloudSettings);
        } else
            app.button(form, "Back to sign in", () -> {
                address = email.getText().toString();
                show("login");
            });
    }
}
