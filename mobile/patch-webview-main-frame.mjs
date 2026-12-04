import {readFileSync,writeFileSync} from 'node:fs';

const dependency=new URL('node_modules/react-native-webview/',import.meta.url);
function patch(path,changes){
 const url=new URL(path,dependency);
 let source=readFileSync(url,'utf8');
 for(const [original,updated] of changes){
  if(source.includes(updated))continue;
  if(source.split(original).length!==2)throw Error('Unsupported react-native-webview source: '+path);
  source=source.replace(original,updated);
 }
 if(source!==readFileSync(url,'utf8'))writeFileSync(url,source);
}
patch('src/RNCWebViewNativeComponent.ts',[
 ['  data: string;\n}>;\nexport type WebViewOpenWindowEvent', '  data: string;\n  isMainFrame: boolean;\n}>;\nexport type WebViewOpenWindowEvent'],
]);
patch('apple/RNCWebViewImpl.m',[
 ['      _onMessage(event);','      event[@"isMainFrame"] = @(message.frameInfo.isMainFrame);\n      _onMessage(event);'],
]);
patch('apple/RNCWebView.mm',[
 ['.data = nullSafeString([dictionary valueForKey:@"data"])','.data = nullSafeString([dictionary valueForKey:@"data"]),\n                    .isMainFrame = static_cast<bool>([[dictionary valueForKey:@"isMainFrame"] boolValue])'],
]);
patch('android/src/main/java/com/reactnativecommunity/webview/RNCWebView.java',[
 ['RNCWebView.this.onMessage(message.getData(), sourceOrigin.toString());','RNCWebView.this.onMessage(message.getData(), sourceOrigin.toString(), isMainFrame);'],
 ['public void onMessage(String message, String sourceUrl) {','public void onMessage(String message, String sourceUrl) {\n        onMessage(message, sourceUrl, false);\n    }\n\n    private void onMessage(String message, String sourceUrl, boolean isMainFrame) {'],
 ['data.putString("data", message);','data.putString("data", message);\n                    data.putBoolean("isMainFrame", isMainFrame);'],
 ['eventData.putString("data", message);','eventData.putString("data", message);\n            eventData.putBoolean("isMainFrame", isMainFrame);'],
]);
patch('android/src/main/java/com/reactnativecommunity/webview/RNCWebViewWrapper.kt',[
 ['import android.graphics.Color\n','import android.graphics.Color\nimport android.graphics.Rect\nimport android.os.Build\n'],
 ['import android.view.View\n','import android.view.View\nimport android.view.WindowManager\n'],
 ['import android.widget.FrameLayout\n','import android.widget.FrameLayout\nimport androidx.core.graphics.Insets\nimport androidx.core.view.ViewCompat\nimport androidx.core.view.WindowInsetsCompat\n'],
 ['    addView(webView)\n  }','    addView(webView)\n'+`    ViewCompat.setOnApplyWindowInsetsListener(this) { _, insets ->
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      fitToKeyboard(ime)
      // Before API 30 the platform has no separate IME inset to clear.
      if (Build.VERSION.SDK_INT >= 30 && ime > 0) {
        WindowInsetsCompat.Builder(insets)
          .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
          .build()
      } else insets
    }
    addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
      ViewCompat.getRootWindowInsets(this)?.let {
        fitToKeyboard(it.getInsets(WindowInsetsCompat.Type.ime()).bottom)
      }
    }
  }

  private fun fitToKeyboard(ime: Int) {
    val overlap = if (ime > 0 && height > 0) {
      val location = IntArray(2)
      getLocationOnScreen(location)
      val keyboardTop = if (Build.VERSION.SDK_INT >= 30) {
        val window = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        window.currentWindowMetrics.bounds.bottom - ime
      } else {
        val visible = Rect()
        getWindowVisibleDisplayFrame(visible)
        visible.bottom
      }
      // Use the wrapper's bounds so an already resized parent needs no extra padding.
      (location[1] + height - keyboardTop).coerceIn(0, height)
    } else 0
    if (paddingBottom == overlap) return
    setPadding(paddingLeft, paddingTop, paddingRight, overlap)
    // React Native does not relayout this wrapper when only its native padding changes.
    measureChild(
      webView,
      View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
      View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
    )
    webView.layout(paddingLeft, paddingTop, width - paddingRight, height - overlap)
  }`],
]);
