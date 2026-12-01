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
    const account = allowed.get(googleSubject(payload.sub));
    if (!account || account.email !== payload.email?.toLowerCase() || payload.exp - payload.iat > 660)
      throw forbidden();
    return account.key;
  };
}
