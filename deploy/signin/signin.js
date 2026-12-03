import {initializeApp} from "firebase/app";
import {getAuth, GoogleAuthProvider, sendPasswordResetEmail, signInWithEmailAndPassword, signInWithPopup, signOut} from "firebase/auth";
import {Authentication} from "gcip-iap";

const byId = id => document.getElementById(id);
const status = byId("status");
const options = byId("options");
const open = byId("open");
const login = byId("login");

function message(error) {
  switch (error.code) {
    case "auth/popup-closed-by-user": return "Google sign-in was closed. You can try again.";
    case "auth/popup-blocked": return "Allow the Google sign-in popup and try again.";
    case "auth/too-many-requests": return "Too many attempts. Please try again later.";
    case "auth/invalid-email": return "Enter a valid email address.";
    case "auth/invalid-credential": return "Check your email and password, or reset your password.";
    case "auth/network-request-failed": return "Could not reach Google. Check your connection and try again.";
    case "auth/admin-restricted-operation": return "This test is invitation only. Choose the invited account.";
    default: return "Sign-in could not finish. Open the test site to try again.";
  }
}

function busy(value) {
  for (const button of document.querySelectorAll("button")) button.disabled = value;
}

async function boot() {
  const response = await fetch("./config.json",{cache:"no-store"});
  if (!response.ok) throw Error("Missing staging configuration");
  const config = await response.json();
  open.href = config.studyOrigin;
  const auth = getAuth(initializeApp({projectId:config.projectId,apiKey:config.apiKey,authDomain:location.hostname}));
  auth.tenantId = config.tenantId;
  const google = new GoogleAuthProvider();
  google.setCustomParameters({prompt:"select_account"});

  function startSignIn() {
    options.hidden = false;
    open.hidden = true;
    status.textContent = "";
    busy(false);
    return new Promise(resolve => {
      async function signIn(action) {
        busy(true);
        status.textContent = "";
        try {
          const credential = await action();
          if (!credential.user.emailVerified) {
            await signOut(auth);
            status.textContent = "Use the password reset email to verify this address, or continue with Google.";
            return;
          }
          login.reset();
          options.hidden = true;
          status.textContent = "Opening bunny geo…";
          resolve(credential);
        } catch (error) {status.textContent = message(error);}
        finally {busy(false);}
      }
      byId("google").onclick = () => signIn(() => signInWithPopup(auth,google));
      login.onsubmit = event => {
        event.preventDefault();
        void signIn(() => signInWithEmailAndPassword(auth,byId("email").value.trim(),byId("password").value));
      };
      byId("send-password-email").onclick = async () => {
        if (!byId("email").reportValidity()) return;
        busy(true);
        try {
          await sendPasswordResetEmail(auth,byId("email").value.trim());
          status.textContent = "If this address is invited, check your inbox for the password setup link.";
        } catch (error) {status.textContent = message(error);}
        finally {busy(false);}
      };
    });
  }
  if (!location.search) {
    status.textContent = "Open the test site to start a sign-in session.";
    open.hidden = false;
    return;
  }
  new Authentication({
    getAuth(apiKey,tenantId) {
      if (apiKey !== config.apiKey || tenantId !== config.tenantId) throw Error("Unexpected sign-in request");
      return auth;
    },
    startSignIn,
    completeSignOut() {
      status.textContent = "You are signed out.";
      open.hidden = false;
      return Promise.resolve();
    },
    handleError(error) { options.hidden = true; status.textContent = message(error); open.hidden = false; },
  }).start();
}
boot().catch(()=>{status.textContent = "The test sign-in page could not load. Please reload it.";});
