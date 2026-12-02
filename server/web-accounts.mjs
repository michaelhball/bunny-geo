import {createHash} from "node:crypto";
import {createRemoteJWKSet, jwtVerify} from "jose";

const issuer = "https://cloud.google.com/iap";
const googleKeys = createRemoteJWKSet(new URL("https://www.gstatic.com/iap/verify/public_key-jwk"));
const forbidden = () => Object.assign(Error("This Google account does not have access."), {status:403});

function googleSubject(value) {
  // Google accounts have numeric IDs. IAP can qualify them by identity provider.
  return typeof value === "string" && /^(?:accounts\.google\.com:)?(\d{1,32})$/.exec(value)?.[1];
}

export function webAccounts({audience, owner, guests = [], keys = googleKeys}) {
  if (!audience || !owner) throw Error("Configure the IAP audience and owner account.");
  const allowed = new Map();
  for (const account of [owner, ...guests]) {
    const subject = googleSubject(account.subject);
    if (!subject || !account.email?.includes("@") || allowed.has(subject))
      throw Error("Configure a distinct Google identity for each study account.");
    allowed.set(subject, {
      email:account.email.trim().toLowerCase(),
      key:account === owner ? "owner" : createHash("sha256").update(issuer + "/" + subject).digest("hex"),
    });
  }
  return identifyGoogleAccount(audience, keys, (subject, email) => {
    const account = allowed.get(subject);
    if (!account || account.email !== email) throw forbidden();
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
  if (!audience || !email || !project || !tenant || !uid || [project,tenant,uid].some(s => /[/:]/.test(s)))
    throw Error("Configure the isolated Identity Platform account.");
  const invite = email.trim().toLowerCase();
  const prefix = `securetoken.google.com/${project}/${tenant}:`;
  const key = createHash("sha256").update(prefix + uid).digest("hex");
  return identifyIapAccount(audience, keys, payload => {
    let claims = payload.gcip;
    if (typeof claims === "string") {
      try { claims = JSON.parse(claims); } catch { throw forbidden(); }
    }
    if (payload.sub !== prefix + uid || typeof payload.email !== "string" || payload.email.toLowerCase() !== prefix + invite ||
        claims?.sub !== uid || claims.email_verified !== true || typeof claims.email !== "string" || claims.email.toLowerCase() !== invite ||
        claims.firebase?.tenant !== tenant || !["password","google.com"].includes(claims.firebase.sign_in_provider))
      throw forbidden();
    return key;
  });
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
