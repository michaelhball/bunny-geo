import {initializeApp} from "firebase/app";
import {getAuth, GoogleAuthProvider, sendPasswordResetEmail, signInWithEmailAndPassword, signInWithPopup, signOut} from "firebase/auth";
import {Authentication} from "gcip-iap";

const byId = id => document.getElementById(id);
const status = byId("status");
const options = byId("options");
const addPassword = byId("link-password");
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

// Improved email privacy uses accounts:signUp with the existing ID token for linking.
// The provider attaches the password to the signed-in UID in the same tenant.
async function offerPassword(credential, config) {
  options.hidden = true;
  addPassword.hidden = false;
  byId("heading").textContent = "Add a password";
  status.textContent = "Use either sign-in method for " + credential.user.email + ".";
  busy(false);
  byId("new-password").focus();
  await new Promise(resolve => {
    byId("skip").onclick = resolve;
    addPassword.onsubmit = async event => {
      event.preventDefault();
      busy(true);
      try {
        const response = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=" + encodeURIComponent(config.apiKey), {
          method:"POST", headers:{"Content-Type":"application/json"}, credentials:"omit",
          body:JSON.stringify({idToken:await credential.user.getIdToken(), tenantId:config.tenantId,
            email:credential.user.email, password:byId("new-password").value, returnSecureToken:true}),
        });
        const data = await response.json();
        if (!response.ok || data.localId !== credential.user.uid) {
          status.textContent = data.error?.message?.startsWith("WEAK_PASSWORD") ? "Choose a stronger password." :
            "Could not add that password. Try again, or continue with Google and use the password reset link later.";
          return;
        }
        resolve();
      } catch {
        status.textContent = "Could not reach Google. Try saving again.";
      } finally { busy(false); }
    };
  });
  addPassword.reset();
  addPassword.hidden = true;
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
          if (credential.providerId === "google.com" && !credential.user.providerData.some(p => p.providerId === "password"))
            await offerPassword(credential,config);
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
      byId("reset").onclick = async () => {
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
