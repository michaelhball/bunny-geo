import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Atlas", sessionRole: session.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        // Opens the collection of whoever is signed in before any screen asks for it.
        _ = Cloud.shared
        let tabs = UITabBarController()
        tabs.viewControllers = [
            Navigation(root: StudyViewController(), barOnRoot: false), Navigation(root: BrowseViewController(), barOnRoot: false),
            Navigation(root: GamesViewController(), barOnRoot: false), Navigation(root: StatsViewController(), barOnRoot: true),
            Navigation(root: SettingsViewController(), barOnRoot: true),
        ]
        tabs.tabBar.tintColor = Theme.accent
        window.rootViewController = tabs
        window.tintColor = Theme.accent
        window.overrideUserInterfaceStyle = .light
        self.window = window
        window.makeKeyAndVisible()
    }

    func sceneDidBecomeActive(_ scene: UIScene) { Cloud.shared.appOpened() }
    func sceneDidEnterBackground(_ scene: UIScene) { Cloud.shared.appLeft() }
}

/// A tab's screens. Screens with their own heading hide the navigation bar; screens opened from them show it.
final class Navigation: UINavigationController, UINavigationControllerDelegate {
    private let barOnRoot: Bool

    init(root: UIViewController, barOnRoot: Bool) {
        self.barOnRoot = barOnRoot
        super.init(rootViewController: root)
        delegate = self
        isNavigationBarHidden = !barOnRoot
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    func navigationController(_ navigationController: UINavigationController, willShow viewController: UIViewController, animated: Bool) {
        setNavigationBarHidden(viewController === viewControllers.first && !barOnRoot, animated: animated)
    }
}
