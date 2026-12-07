import {createHash} from "node:crypto";
import {createRemoteJWKSet, jwtVerify} from "jose";

const issuer = "https://cloud.google.com/iap";
const googleKeys = createRemoteJWKSet(new URL("https://www.gstatic.com/iap/verify/public_key-jwk"));
const forbidden = () => Object.assign(Error("This Google account does not have access."), {status:403, signIn:"rejected"});

function googleSubject(value) {
  // Google accounts have numeric IDs. IAP can qualify them by identity provider.
  return typeof value === "string" && /^(?:accounts\.google\.com:)?(\d{1,32})$/.exec(value)?.[1];
}

export function webAccounts({audience, owner, guests = [], identityPlatform, keys = googleKeys}) {
  if (!audience || !owner) throw Error("Configure the IAP audience and owner account.");
  const allowed = new Map(), emails = new Set(), linked = [];
  for (const account of [owner, ...guests]) {
    const subject = googleSubject(account.subject);
    const email = account.email?.trim().toLowerCase();
    if (!email?.includes("@") || emails.has(email) || (account.subject && !subject) ||
        (!subject && !identityPlatform) || (subject && allowed.has(subject)))
      throw Error("Configure a distinct identity for each study account.");
    emails.add(email);
    const key = account === owner ? "owner" : subject ? createHash("sha256").update(issuer + "/" + subject).digest("hex") : undefined;
    if (subject) allowed.set(subject,{email,key});
    if (identityPlatform) linked.push({uid:account.uid,email,key});
  }
  const external = identityPlatform && linkedIdentities(identityPlatform,linked);
  return identifyIapAccount(audience, keys, payload => {
    if (external && payload.gcip !== undefined) return external(payload);
    const account = allowed.get(googleSubject(payload.sub));
    if (!account || typeof payload.email !== "string" || account.email !== payload.email.toLowerCase()) throw forbidden();
    return account.key;
  });
}

// The isolated service starts with an email invitation and no existing data.
// A verified Google subject identifies the user's disposable workspace.
export function invitedTestAccount({audience, email, keys = googleKeys}) {
  const invite = email?.trim().toLowerCase();
  if (!audience || !invite || !/^[^\s@]+@[^\s@]+$/.test(invite))
    throw Error("Configure the test IAP audience and one invited email.");
  return identifyGoogleAccount(audience, keys, (subject, actualEmail) => {
    if (actualEmail !== invite) throw forbidden();
    return createHash("sha256").update("signin-test/" + issuer + "/" + subject).digest("hex");
  });
}

// IAP signs the provider identity, tenant and verification status together.
// Pin the provisioned UID so re-registering an email cannot claim its progress.
export function linkedTestAccount({audience, email, project, tenant, uid, keys = googleKeys}) {
  if (!audience || !email) throw Error("Configure the isolated Identity Platform account.");
  return identifyIapAccount(audience, keys, linkedIdentities({project,tenant},[{uid,email}]));
}

function linkedIdentities({project,tenant}, accounts) {
  if (!project || !tenant || [project,tenant].some(s => /[/:]/.test(s))) throw Error("Configure the Identity Platform project and tenant.");
  const prefix = `securetoken.google.com/${project}/${tenant}:`;
  const allowed = new Map();
  for (const {uid,email,key} of accounts) {
    if (typeof uid !== "string" || !uid || /[/:]/.test(uid) || allowed.has(prefix + uid))
      throw Error("Configure a distinct Identity Platform UID for each account.");
    allowed.set(prefix + uid,{uid,email:email.trim().toLowerCase(),key:key ?? createHash("sha256").update(prefix + uid).digest("hex")});
  }
  return payload => {
    const account = allowed.get(payload.sub);
    let claims = payload.gcip;
    if (typeof claims === "string") {
      try { claims = JSON.parse(claims); } catch { throw forbidden(); }
    }
    if (!account || typeof payload.email !== "string" || payload.email.toLowerCase() !== prefix + account.email ||
        claims?.sub !== account.uid || claims.email_verified !== true || typeof claims.email !== "string" ||
        claims.email.toLowerCase() !== account.email || claims.firebase?.tenant !== tenant ||
        !["password","google.com"].includes(claims.firebase.sign_in_provider)) throw forbidden();
    return account.key;
  };
}

function identifyGoogleAccount(audience, keys, lookup) {
  return identifyIapAccount(audience, keys, payload => {
    const subject = googleSubject(payload.sub);
    if (!subject || typeof payload.email !== "string") throw forbidden();
    return lookup(subject, payload.email.toLowerCase());
  });
}

function identifyIapAccount(audience, keys, lookup) {
  return async assertion => {
    if (!assertion || typeof assertion !== "string") throw forbidden();
    let payload;
    try {
      ({payload} = await jwtVerify(assertion, keys, {
        issuer, audience, algorithms:["ES256"], clockTolerance:30, maxTokenAge:"10m",
        requiredClaims:["iat","exp","email","sub"],
      }));
    } catch (error) {
      if (error.code === "ERR_JWKS_TIMEOUT" || error instanceof TypeError)
        throw Object.assign(Error("Google sign-in verification is temporarily unavailable."), {status:503});
      throw forbidden();
    }
    if (payload.exp - payload.iat > 660) throw forbidden();
    return lookup(payload);
  };
}
