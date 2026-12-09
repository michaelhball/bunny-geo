import UIKit

/// Signs in to an invited account with email and password, or emails a link that sets a first
/// password or resets one.
final class SignInViewController: UIViewController, UITextFieldDelegate {
    private enum Mode { case signIn, create, recover }
    private var mode = Mode.signIn
    private let panel = Theme.stack(spacing: 12)
    private let email = UITextField()
    private let password = UITextField()
    private let status = Theme.label("", size: 15, color: Theme.red)
    private var busy = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.paper
        let scroll = UIScrollView()
        scroll.keyboardDismissMode = .interactive
        scroll.translatesAutoresizingMaskIntoConstraints = false
        panel.translatesAutoresizingMaskIntoConstraints = false
        panel.isLayoutMarginsRelativeArrangement = true
        panel.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 20, leading: 20, bottom: 24, trailing: 20)
        view.addSubview(scroll)
        scroll.addSubview(panel)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            panel.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            panel.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            panel.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor),
            panel.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor),
        ])
        for (field, name) in [(email, "Email"), (password, "Password")] {
            field.placeholder = name
            field.accessibilityIdentifier = name
            field.borderStyle = .roundedRect
            field.autocapitalizationType = .none
            field.autocorrectionType = .no
            field.delegate = self
            field.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        }
        email.keyboardType = .emailAddress
        email.textContentType = .username
        email.returnKeyType = .next
        password.isSecureTextEntry = true
        password.textContentType = .password
        password.returnKeyType = .go
        show(.signIn)
    }

    private func show(_ next: Mode) {
        mode = next
        panel.arrangedSubviews.forEach { $0.removeFromSuperview() }
        title = next == .signIn ? "Sign in" : next == .create ? "Create a password" : "Reset your password"
        panel.addArrangedSubview(Theme.label(title ?? "", size: 24, bold: true))
        if next != .signIn {
            panel.addArrangedSubview(Theme.label(next == .create ? "We’ll email you a link to choose your first password."
                                                 : "We’ll email you a link to reset your password.", size: 15, color: Theme.muted))
        }
        panel.addArrangedSubview(email)
        if next == .signIn { panel.addArrangedSubview(password) }
        status.text = ""
        panel.addArrangedSubview(status)
        let submit = next == .signIn ? "Sign in" : next == .create ? "Send setup link" : "Send reset link"
        panel.addArrangedSubview(Theme.button(submit, primary: true) { [weak self] in self?.submit() })
        if next == .signIn {
            panel.addArrangedSubview(Theme.button("Create a password") { [weak self] in self?.show(.create) })
            panel.addArrangedSubview(Theme.button("Forgot password?") { [weak self] in self?.show(.recover) })
        } else {
            panel.addArrangedSubview(Theme.button("Back to sign in") { [weak self] in self?.show(.signIn) })
        }
    }

    private func showSent(create: Bool) {
        panel.arrangedSubviews.forEach { $0.removeFromSuperview() }
        panel.addArrangedSubview(Theme.label("Check your email", size: 24, bold: true))
        panel.addArrangedSubview(Theme.label("Open the link to \(create ? "choose" : "reset") your password, then sign in here."))
        panel.addArrangedSubview(Theme.button("Back to sign in") { [weak self] in self?.show(.signIn) })
    }

    func textFieldShouldReturn(_ field: UITextField) -> Bool {
        if field === email && mode == .signIn { password.becomeFirstResponder() } else { submit() }
        return true
    }

    private func submit() {
        let address = (email.text ?? "").trimmingCharacters(in: .whitespaces)
        guard !busy else { return }
        guard !address.isEmpty else {
            status.text = "Enter your email address."
            return
        }
        guard mode != .signIn || !(password.text ?? "").isEmpty else {
            status.text = "Enter your password."
            return
        }
        busy = true
        status.text = ""
        view.endEditing(true)
        let chosen = mode, secret = password.text ?? ""
        Task { @MainActor in
            defer { busy = false }
            do {
                if chosen == .signIn {
                    try await Cloud.shared.signIn(email: address, password: secret)
                    password.text = ""
                    navigationController?.popViewController(animated: true)
                } else {
                    try await Identity.sendLink(email: address, create: chosen == .create)
                    showSent(create: chosen == .create)
                }
            } catch {
                status.text = error.localizedDescription
            }
        }
    }
}
