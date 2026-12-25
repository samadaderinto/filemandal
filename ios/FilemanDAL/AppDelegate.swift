import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        let win = UIWindow(frame: UIScreen.main.bounds)
        let rootVC = MainViewController()
        if let url = launchOptions?[.url] as? URL {
            rootVC.enqueueOpenURL(url)
        }
        win.rootViewController = rootVC
        win.makeKeyAndVisible()
        self.window = win
        return true
    }

    func application(
        _ app: UIApplication,
        open url: URL,
        options: [UIApplication.OpenURLOptionsKey: Any] = [:]
    ) -> Bool {
        if let rootVC = window?.rootViewController as? MainViewController {
            rootVC.enqueueOpenURL(url)
        }
        return true
    }
}
