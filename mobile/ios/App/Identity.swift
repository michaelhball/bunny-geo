import Foundation
import Security

/// Identity Platform issues the sign-in; only the study API names the account it opens.
enum Identity {
    static let portal = URL(string: "https://bunny-geo-login-mhsb.firebaseapp.com/")!
    static let api = URL(string: "https://geo.agiantbunny.com/api/")!
    private static let project = "mhsb-prod"
    private static let provider = "https://identitytoolkit.googleapis.com/v1/accounts:"
    private static let renewal = "https://securetoken.googleapis.com/v1/token?key="

    struct Configuration: Codable { let key: String, tenant: String }
    /// The ID token, the refresh token that renews it, and when the ID token ends, in seconds since 1970.
    struct Tokens: Codable { let uid: String, id: String, refresh: String, expires: Double }

    struct Failure: LocalizedError {
        let code: String
        let errorDescription: String?
        init(_ message: String, code: String = "") {
            self.code = code
            errorDescription = message
        }
    }

    /// The sign-in page's settings, which must name this app's project and study address.
    static func configuration() async throws -> Configuration {
        let c = try await send(portal.appendingPathComponent("config.json"))
        guard c.text("projectId") == project, c.text("studyOrigin") + "/api/" == api.absoluteString else {
            throw Failure("The sign-in configuration does not match this app.")
        }
        return Configuration(key: c.text("apiKey"), tenant: c.text("tenantId"))
    }

    static func password(_ c: Configuration, email: String, password: String) async throws -> Tokens {
        let r = try await send(endpoint("signInWithPassword", c), json: [
            "email": email, "password": password, "returnSecureToken": true, "tenantId": c.tenant])
        guard r["idToken"] != nil else { throw Failure("Sign in with the method already linked to this address.") }
        return Tokens(uid: r.text("localId"), id: r.text("idToken"), refresh: r.text("refreshToken"), expires: expiry(r["expiresIn"]))
    }

    /// Emails a link that sets a first password or resets one. An address that is not invited gets
    /// the same answer as one that is.
    static func sendLink(email: String, create: Bool) async throws {
        let c = try await configuration()
        var body: JSON = ["requestType": create ? "EMAIL_SIGNIN" : "PASSWORD_RESET", "email": email, "tenantId": c.tenant]
        if create {
            body["continueUrl"] = portal.absoluteString
            body["canHandleCodeInApp"] = true
        }
        do {
            _ = try await send(endpoint("sendOobCode", c), json: body)
        } catch let failure as Failure where failure.code == "EMAIL_NOT_FOUND" || failure.code == "ADMIN_ONLY_OPERATION" {}
    }

    /// A new ID token for the same user. Throws when the refresh token no longer works.
    static func renew(_ c: Configuration, _ tokens: Tokens) async throws -> Tokens {
        var request = URLRequest(url: URL(string: renewal + encode(c.key))!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data("grant_type=refresh_token&refresh_token=\(encode(tokens.refresh))".utf8)
        let r = try await send(request)
        guard r.text("user_id") == tokens.uid else { throw Failure("The renewed sign-in does not match this account.", code: "USER_NOT_FOUND") }
        return Tokens(uid: tokens.uid, id: r.text("id_token"), refresh: r.text("refresh_token"), expires: expiry(r["expires_in"]))
    }

    /// Codes after which the saved sign-in can never be renewed.
    static let ended: Set<String> = ["INVALID_REFRESH_TOKEN", "TOKEN_EXPIRED", "USER_DISABLED", "USER_NOT_FOUND", "INVALID_GRANT"]

    private static func endpoint(_ method: String, _ c: Configuration) -> URL {
        URL(string: provider + method + "?key=" + encode(c.key))!
    }

    private static func encode(_ text: String) -> String {
        text.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? text
    }

    // The provider sends the lifetime in seconds as text.
    private static func expiry(_ value: Any?) -> Double {
        let seconds = (value as? String).flatMap(Double.init) ?? (value as? NSNumber)?.doubleValue ?? 3600
        return Date().timeIntervalSince1970 + seconds
    }

    private static func send(_ url: URL, json body: JSON? = nil) async throws -> JSON {
        var request = URLRequest(url: url)
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        return try await send(request)
    }

    private static func send(_ request: URLRequest) async throws -> JSON {
        var request = request
        request.timeoutInterval = 15
        let data: Data, response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: request)
        } catch {
            throw Failure("Could not reach sign-in. Please try again.")
        }
        let reply = (try? JSONSerialization.jsonObject(with: data)) as? JSON ?? [:]
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            let code = (reply.object("error")?.text("message") ?? "").components(separatedBy: " : ")[0]
            throw Failure(message(code), code: code)
        }
        return reply
    }

    private static func message(_ code: String) -> String {
        switch code {
        case "INVALID_LOGIN_CREDENTIALS", "INVALID_PASSWORD", "EMAIL_NOT_FOUND": return "Check your email and password."
        case "TOO_MANY_ATTEMPTS_TRY_LATER": return "Too many attempts. Try again later."
        case "ADMIN_ONLY_OPERATION", "USER_DISABLED": return "Use an invited account to sign in."
        case "INVALID_EMAIL": return "Enter a valid email address."
        default: return code.isEmpty ? "Sign-in could not finish. Please try again." : "Sign-in could not finish (\(code)). Please try again."
        }
    }
}

/// Keeps the renewable sign-in in the keychain, on this device only, so a restored backup on
/// another device asks for the password again.
enum Keychain {
    static var service = "com.agiantbunny.geo.signin"

    private static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "study"]
    }

    static func save(_ data: Data) throws {
        SecItemDelete(query as CFDictionary)
        var item = query
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else {
            throw Identity.Failure("Could not securely save sign-in on this device.")
        }
    }

    static func load() -> Data? {
        var request = query
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(request as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }

    static func clear() { SecItemDelete(query as CFDictionary) }
}
