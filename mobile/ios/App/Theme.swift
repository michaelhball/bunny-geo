import UIKit

/// The app's colours and controls, the same as the Android app's.
enum Theme {
    static let ink = UIColor(hex: 0x173540)
    static let muted = UIColor(hex: 0x766d60)
    static let accent = UIColor(hex: 0x0b4f6c)
    static let line = UIColor(hex: 0xe5e1dc)
    static let paper = UIColor.white
    static let back = UIColor(hex: 0xf4efe5)
    static let ocean = UIColor(hex: 0xd9eaf2)
    static let land = UIColor(hex: 0xfaf9f2)
    static let edge = UIColor(hex: 0x82938a)
    static let green = UIColor(hex: 0x397451)
    static let red = UIColor(hex: 0xb7453f)
    static let pin = UIColor(hex: 0xb36a3e)

    static func label(_ text: String, size: CGFloat = 16, bold: Bool = false, color: UIColor = ink) -> UILabel {
        let label = UILabel()
        label.text = text
        label.numberOfLines = 0
        label.textColor = color
        label.font = bold ? .systemFont(ofSize: size, weight: .semibold) : .systemFont(ofSize: size)
        label.adjustsFontForContentSizeCategory = true
        return label
    }

    /// A plain bordered button; a primary one is filled with the accent colour.
    static func button(_ title: String, primary: Bool = false, action: @escaping () -> Void) -> UIButton {
        var config = primary ? UIButton.Configuration.filled() : UIButton.Configuration.bordered()
        config.title = title
        config.baseBackgroundColor = primary ? accent : paper
        config.baseForegroundColor = primary ? paper : accent
        config.cornerStyle = .medium
        config.contentInsets = NSDirectionalEdgeInsets(top: 10, leading: 14, bottom: 10, trailing: 14)
        config.background.strokeColor = primary ? accent : line
        config.background.strokeWidth = 1
        let button = UIButton(configuration: config, primaryAction: UIAction { _ in action() })
        button.titleLabel?.numberOfLines = 0
        return button
    }

    static func stack(_ views: [UIView] = [], axis: NSLayoutConstraint.Axis = .vertical, spacing: CGFloat = 10) -> UIStackView {
        let stack = UIStackView(arrangedSubviews: views)
        stack.axis = axis
        stack.spacing = spacing
        return stack
    }
}

extension UIColor {
    convenience init(hex: UInt32, alpha: CGFloat = 1) {
        self.init(red: CGFloat((hex >> 16) & 255) / 255, green: CGFloat((hex >> 8) & 255) / 255,
                  blue: CGFloat(hex & 255) / 255, alpha: alpha)
    }
}

extension UIViewController {
    func showError(_ error: Error, title: String = "Something went wrong") {
        let alert = UIAlertController(title: title, message: error.localizedDescription, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(alert, animated: true)
    }
}
