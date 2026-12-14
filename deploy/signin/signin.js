import {initializeApp} from "firebase/app";
import {
  getAuth, GoogleAuthProvider, initializeAuth, inMemoryPersistence, isSignInWithEmailLink,
  sendPasswordResetEmail, sendSignInLinkToEmail, signInWithEmailAndPassword, signInWithEmailLink,
  signInWithPopup, signOut, updateCurrentUser,
} from "firebase/auth";
import {Authentication} from "gcip-iap";
import {createFirstPassword} from "./first-password.js";
import {retryLater} from "./retry.js";

// Browsers that show the raster favicon get the file drawn for the browser's theme: a dark blue
// bunny in a light theme and a white one in a dark theme. The SVG favicon follows the theme itself.
const darkTheme = matchMedia("(prefers-color-scheme: dark)");
const rasterIcon = document.querySelector('link[rel="icon"][href^="/favicon.ico"]');
const lightIcon = rasterIcon?.getAttribute("href");
function followTheme() {
  if (rasterIcon && lightIcon) rasterIcon.setAttribute("href", darkTheme.matches ? lightIcon.replace("/favicon.ico", "/favicon-dark.ico") : lightIcon);
}
followTheme();
darkTheme.addEventListener("change", followTheme);

const byId = id => document.getElementById(id);
// Sets an element's text, with each "bunnygeo" in it set as the name (.name in signin.css).
function setNamed(element, text) {
  const line = document.createElement("span");
  for (const part of text.split(/(bunnygeo)/)) {
    if (part !== "bunnygeo") {
      line.append(part);
      continue;
    }
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = part;
    line.append(name);
  }
  element.replaceChildren(line);
}
const status = byId("status");
const heading = byId("heading");
const options = byId("options");
const open = byId("open");
const login = byId("login");
const email = byId("email");
const password = byId("password");

// The study site renews an expired sign-in by opening this page in a hidden frame. A form there
// would stay hidden, so the page tells the study site instead that the browser has to sign in
// again, or that the renewal failed, and the study site reloads to show this page.
const framed = window.parent !== window;
function tellStudySite(config, result) {
  window.parent.postMessage({bunnyGeoSignIn:result}, config.studyOrigin);
}

// "opening" shows only the logo while a signed-in visitor passes through; "card" shows the sign-in panel.
function view(name) { document.body.dataset.view = name; }

function message(error) {
  switch (error.code) {
    case "auth/popup-closed-by-user": return "Google sign-in was closed. You can try again.";
    case "auth/popup-blocked": return "Allow the Google sign-in popup and try again.";
    case "auth/too-many-requests": return "Too many attempts. Please try again later.";
    case "auth/invalid-email": return "Enter a valid email address.";
    case "auth/invalid-credential": return "Check your email and password, or choose Forgot password.";
    case "auth/password-does-not-meet-requirements": return "Choose Forgot password? to set a password of at least 15 characters.";
    case "auth/network-request-failed": return "Could not reach Google. Check your connection and try again.";
    case "auth/admin-restricted-operation": return "Access is invitation only. Use your invited address.";
    // The code names the failing step when someone reports the message.
    default: return error.code ? `Sign-in could not finish (${error.code}). Please try again.` : "Sign-in could not finish. Please try again.";
  }
}

function busy(value) {
  for (const button of document.querySelectorAll("button")) button.disabled = value;
}

// Only remember an address the user typed in this browser. A link opened elsewhere asks again.
const pendingEmailKey = "bunny-geo.password-setup.email";
function rememberEmail(value) {
  try {
    if (value) localStorage.setItem(pendingEmailKey,value);
    else localStorage.removeItem(pendingEmailKey);
  } catch { /* The form also works with browser storage disabled. */ }
}

function choosePassword(auth) {
  const link = location.href;
  const setup = byId("setup");
  const address = byId("setup-email");
  const newPassword = byId("new-password");
  const setupAuth = initializeAuth(initializeApp(auth.app.options,"password-setup"),{persistence:inMemoryPersistence});
  setupAuth.tenantId = auth.tenantId;
  let verifiedUser;
  try { address.value = localStorage.getItem(pendingEmailKey) || ""; } catch {}
  view("card");
  heading.textContent = "Create a password";
  status.textContent = "Use the email address that received this link.";
  setup.hidden = false;
  (address.value ? newPassword : address).focus();
  setup.onsubmit = async event => {
    event.preventDefault();
    busy(true);
    status.textContent = "";
    try {
      if (!verifiedUser) {
        const credential = await signInWithEmailLink(setupAuth,address.value.trim(),link);
        verifiedUser = credential.user;
        address.readOnly = true;
        history.replaceState(null,"",location.pathname);
      }
      const created = await createFirstPassword(verifiedUser,newPassword.value);
      if (!created) {
        rememberEmail("");
        setup.reset();
        setup.hidden = true;
        heading.textContent = "Your password is already set";
        status.textContent = "Return to sign in or recover your password.";
        open.hidden = false;
        open.focus();
        return;
      }
    } catch (error) {
      switch (error.code) {
        case "auth/weak-password":
        case "auth/password-does-not-meet-requirements":
          status.textContent = "Use a passphrase of at least 15 characters.";
          newPassword.focus();
          break;
        case "auth/invalid-action-code":
        case "auth/expired-action-code":
        case "auth/invalid-email":
        case "auth/invalid-credential":
          setNamed(status, "Check that the email matches the link. If the link has expired or was already used, return to bunnygeo to request another.");
          open.hidden = false;
          break;
        default: status.textContent = message(error); open.hidden = false;
      }
      busy(false);
      return;
    }
    rememberEmail("");
    setup.reset();
    setup.hidden = true;
    heading.textContent = "Password created";
    status.textContent = "charting…";
    try {
      await updateCurrentUser(auth,verifiedUser);
      location.replace(open.href);
    } catch {
      setNamed(status, "Your password is ready. Return to bunnygeo to sign in.");
      open.hidden = false;
    }
  };
}

function startSignIn(auth) {
  const google = new GoogleAuthProvider();
  google.setCustomParameters({prompt:"select_account"});
  let mode;
  function show(next) {
    mode = next;
    view("card");
    const signingIn = next === "login";
    const creating = next === "create";
    heading.textContent = signingIn ? "Sign in" : creating ? "Create a password" : "Reset your password";
    status.textContent = signingIn ? "" : creating ? "We’ll email you a link to choose your first password." : "We’ll email you a link to reset your password.";
    options.hidden = false;
    open.hidden = true;
    login.hidden = false;
    byId("google-option").hidden = !signingIn;
    byId("password-options").hidden = !signingIn;
    byId("back").hidden = signingIn;
    byId("current-password").hidden = !signingIn;
    password.disabled = !signingIn;
    password.value = "";
    byId("submit-login").textContent = signingIn ? "Sign in" : creating ? "Send setup link" : "Send reset link";
    busy(false);
  }

  show("login");
  for (const [id,next] of [["create","create"],["recover","recover"],["back","login"]]) {
    byId(id).onclick = () => { show(next); email.focus(); };
  }
  return new Promise(resolve => {
    async function signIn(action) {
      busy(true);
      status.textContent = "";
      try {
        const credential = await action();
        if (!credential.user.emailVerified) {
          await signOut(auth);
          status.textContent = "Choose Create a password to verify your invited email, or continue with Google.";
          return;
        }
        login.reset();
        options.hidden = true;
        status.textContent = "charting…";
        view("opening");
        resolve(credential);
      } catch (error) {status.textContent = message(error);}
      finally {busy(false);}
    }
    byId("google").onclick = () => signIn(() => signInWithPopup(auth,google));
    login.onsubmit = async event => {
      event.preventDefault();
      const address = email.value.trim();
      if (mode === "login") {
        return signIn(() => signInWithEmailAndPassword(auth,address,password.value));
      }
      const creating = mode === "create";
      busy(true);
      try {
        if (creating) {
          await sendSignInLinkToEmail(auth,address,{url:location.origin + "/",handleCodeInApp:true});
          rememberEmail(address);
        } else {
          await sendPasswordResetEmail(auth,address);
        }
      } catch (error) {
        if (!["auth/user-not-found","auth/admin-restricted-operation"].includes(error.code)) {
          status.textContent = message(error);
          return;
        }
      } finally {busy(false);}
      login.hidden = true;
      heading.textContent = "Check your email";
      status.textContent = creating ? "If your address is invited, open the email link to choose your password." : "If your account exists, open the password reset email.";
      heading.focus();
    };
  });
}

async function boot() {
  const response = await fetch("./config.json",{cache:"no-store"});
  if (!response.ok) throw Error("Missing authentication configuration");
  const config = await response.json();
  open.href = config.studyOrigin;
  const auth = getAuth(initializeApp({projectId:config.projectId,apiKey:config.apiKey,authDomain:config.authDomain || location.hostname}));
  auth.tenantId = config.tenantId;
  if (isSignInWithEmailLink(auth,location.href)) {
    choosePassword(auth);
    return;
  }
  if (!location.search) {
    view("card");
    setNamed(status, "Open bunnygeo to sign in.");
    setNamed(open, "Open bunnygeo");
    open.hidden = false;
    return;
  }
  let retries = 0;
  new Authentication({
    getAuth(apiKey,tenantId) {
      if (apiKey !== config.apiKey || tenantId !== config.tenantId) throw Error("Unexpected sign-in request");
      return auth;
    },
    startSignIn() {
      if (!framed) return startSignIn(auth);
      tellStudySite(config, "needed");
      return new Promise(() => {});
    },
    completeSignOut() {
      view("card");
      heading.textContent = "Signed out";
      setNamed(status, "You are signed out of bunnygeo.");
      open.textContent = "Sign in again";
      open.hidden = false;
      return Promise.resolve();
    },
    handleError(error) {
      if (retryLater(error, retries)) {
        retries += 1;
        view("opening");
        return;
      }
      if (framed) {
        tellStudySite(config, "failed");
        return;
      }
      view("card");
      options.hidden = true;
      status.textContent = message(error);
      open.textContent = "Try again";
      open.hidden = false;
    },
  }).start();
}
boot().catch(()=>{view("card"); status.textContent = "The sign-in page could not load. Please reload it.";});
