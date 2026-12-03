import {updatePassword} from "firebase/auth";

export async function createFirstPassword(user, password, savePassword = updatePassword) {
  // Firebase uses the same provider ID for email-link users and users with a password.
  const url = new URL("https://identitytoolkit.googleapis.com/v1/accounts:lookup");
  url.searchParams.set("key",user.auth.app.options.apiKey);
  const response = await fetch(url,{
    method:"POST", headers:{"Content-Type":"application/json"}, credentials:"omit",
    body:JSON.stringify({idToken:await user.getIdToken(),tenantId:user.tenantId}),
  });
  if (!response.ok) throw Error("Account lookup failed");
  const {users} = await response.json();
  if (users?.[0]?.localId !== user.uid) throw Error("Account lookup failed");
  if (Number(users[0].passwordUpdatedAt) > 0) return false;
  await savePassword(user,password);
  return true;
}
