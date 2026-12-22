import UIKit
import DCloudUniappRuntime

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        let host = UIViewController()
        let navigation = UINavigationController(rootViewController: host)
        navigation.setNavigationBarHidden(true, animated: false)
        window.rootViewController = navigation
        self.window = window
        window.makeKeyAndVisible()
        DispatchQueue.main.async {
            let options = UniAppXSDKStartOptions()
            options.viewController = host
            options.enableGestureClose = false
            options.animationDuration = 0
            UniAppXSDK.open(options: options) { result in
                if case .failure(let error) = result {
                    NSLog("uni-pack: SDK startup failed: %@", String(describing: error))
                }
            }
        }
    }
}
