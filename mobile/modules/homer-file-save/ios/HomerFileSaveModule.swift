import ExpoModulesCore
import UIKit

private final class ExportDelegate: NSObject, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
  let complete: (String) -> Void

  init(complete: @escaping (String) -> Void) {
    self.complete = complete
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    complete(urls.isEmpty ? "cancelled" : "saved")
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    complete("cancelled")
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    complete("cancelled")
  }
}

public final class HomerFileSaveModule: Module {
  private var exportDelegate: ExportDelegate?

  public func definition() -> ModuleDefinition {
    Name("HomerFileSave")

    AsyncFunction("save") { (url: URL, _: String, promise: Promise) in
      guard self.exportDelegate == nil,
            url.isFileURL,
            FileManager.default.isReadableFile(atPath: url.path),
            let presenter = self.appContext?.utilities?.currentViewController(),
            presenter.viewIfLoaded?.window != nil,
            presenter.presentedViewController == nil else {
        promise.reject("ERR_FILE_SAVE", "The file picker is unavailable.")
        return
      }

      let picker = UIDocumentPickerViewController(forExporting: [url], asCopy: true)
      let delegate = ExportDelegate { [weak self = self] result in
        self?.exportDelegate = nil
        promise.resolve(result)
      }
      self.exportDelegate = delegate
      picker.delegate = delegate
      picker.presentationController?.delegate = delegate
      presenter.present(picker, animated: true)
    }
    .runOnQueue(.main)
  }
}
