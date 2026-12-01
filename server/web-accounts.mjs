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
  return identifyIapAccount(audience, keys, (subject, email) => {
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
  return identifyIapAccount(audience, keys, (subject, actualEmail) => {
    if (actualEmail !== invite) throw forbidden();
    return createHash("sha256").update("signin-test/" + issuer + "/" + subject).digest("hex");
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
    const subject = googleSubject(payload.sub);
    if (!subject || typeof payload.email !== "string" || payload.exp - payload.iat > 660) throw forbidden();
    return lookup(subject, payload.email.toLowerCase());
  };
}
