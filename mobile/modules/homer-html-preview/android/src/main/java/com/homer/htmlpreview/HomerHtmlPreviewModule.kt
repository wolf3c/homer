package com.homer.htmlpreview

import android.content.Context
import android.net.Uri
import android.util.Base64
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.ByteArrayInputStream
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

class HomerHtmlPreviewModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("HomerHtmlPreview")
    View(HtmlPreviewView::class) {
      Events("onResource", "onError", "onOffice")
      Prop("office") { view: HtmlPreviewView, value: String? -> view.office = value }
      OnViewDidUpdateProps { view: HtmlPreviewView -> view.start() }
      AsyncFunction("complete") { view: HtmlPreviewView, id: Int, mime: String?, data: String? ->
        view.complete(id, mime, data)
      }
      OnViewDestroys { view: HtmlPreviewView -> view.close() }
    }
  }
}

class HtmlPreviewView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onResource by EventDispatcher<Map<String, Any>>()
  private val onError by EventDispatcher<Unit>()
  private val onOffice by EventDispatcher<Map<String, String>>()
  var office: String? = null
  private var started = false
  private val host = "${UUID.randomUUID()}.homer-preview.invalid"
  private val prefix = "/content/"
  private val document = "https://$host${prefix}index.html"
  private val pending = ConcurrentHashMap<Int, CompletableFuture<WebResourceResponse?>>()
  private val slots = Semaphore(2, true)
  private val next = AtomicInteger()
  @Volatile private var closed = false
  private val browser = WebView(context)

  init {
    browser.settings.apply {
      javaScriptEnabled = true
      allowFileAccess = false
      allowContentAccess = false
      setGeolocationEnabled(false)
    }
    CookieManager.getInstance().setAcceptThirdPartyCookies(browser, false)
    browser.webChromeClient = object : WebChromeClient() {
      override fun onPermissionRequest(request: PermissionRequest) = request.deny()

      override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
        callback.onReceiveValue(null)
        return true
      }
    }
    browser.webViewClient = object : WebViewClient() {
      override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        close(stopLoading = false)
        onError(Unit)
        return true
      }

      override fun onPageFinished(view: WebView, url: String) {
        val config = office ?: return
        if (!closed && url == document) view.evaluateJavascript("window.homerOfficeNative($config)", null)
      }

      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

      override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        val url = request.url
        if (closed || (url.scheme != "https" && url.scheme != "http")) return denied()
        if (url.host != host) return if (office != null || request.isForMainFrame || url.host?.endsWith(".homer-preview.invalid") == true) denied() else null
        val path = url.encodedPath ?: return denied()
        val main = request.isForMainFrame
        if (request.method != "GET" || url.port != -1 || url.scheme != "https" ||
          !path.startsWith(prefix) || (main && url.toString() != document)) return denied()
        val resource = path.removePrefix(prefix)
        if (office != null && resource != "original") return officeAsset(resource)
        if (!main && (resource.isEmpty() || resource.length > 16000)) return denied()
        val acquired = try { slots.tryAcquire(25, TimeUnit.SECONDS) } catch (_: InterruptedException) { false }
        if (!acquired) return denied()
        val id = next.incrementAndGet()
        try {
          if (closed) return denied()
          val reply = CompletableFuture<WebResourceResponse?>()
          pending[id] = reply
          if (closed) return denied()
          post {
            if (!closed) onResource(if (main) mapOf("id" to id) else mapOf("id" to id, "resource" to resource))
          }
          val response = try { reply.get(25, TimeUnit.SECONDS) } catch (_: Exception) { null }
          if (response == null && main) post { if (!closed) onError(Unit) }
          return response ?: denied()
        } finally {
          pending.remove(id)
          slots.release()
        }
      }
    }
    addView(browser, ViewGroup.LayoutParams(-1, -1))
    post { start() }
  }

  fun start() {
    if (started || closed) return
    started = true
    if (office != null) browser.addJavascriptInterface(object {
      @JavascriptInterface fun postMessage(message: String) {
        if (message.length <= 24000) post { if (!closed) onOffice(mapOf("message" to message)) }
      }
    }, "HomerOffice")
    browser.loadUrl(document)
  }

  private fun officeAsset(resource: String): WebResourceResponse {
    if (!resource.matches(Regex("""(?:index\.html|entry\.js|NOTICES\.txt|vendor/(?:assets/)?[\w.-]+)"""))) return denied()
    val type = when (resource.substringAfterLast('.')) {
      "html" -> "text/html"
      "mjs", "js" -> "text/javascript"
      "wasm" -> "application/wasm"
      "txt" -> "text/plain"
      else -> return denied()
    }
    return try {
      WebResourceResponse(type, if (type == "application/wasm") null else "UTF-8", 200, "OK",
        mapOf("Content-Security-Policy" to officePolicy, "X-Content-Type-Options" to "nosniff",
          "Permissions-Policy" to "camera=(), microphone=(), geolocation=()"), context.assets.open("homer-office/$resource"))
    } catch (_: java.io.IOException) { denied() }
  }

  private val officePolicy = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:; style-src 'unsafe-inline'; img-src blob: data:; font-src blob: data:; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'"

  fun complete(id: Int, mime: String?, encoded: String?) {
    val reply = pending[id] ?: return
    val type = mime?.substringBefore(';')
    if (type.isNullOrBlank() || encoded == null) {
      reply.complete(null)
      return
    }
    val bytes = try { Base64.decode(encoded, Base64.DEFAULT) } catch (_: IllegalArgumentException) {
      reply.complete(null)
      return
    }
    reply.complete(WebResourceResponse(type, if (type.startsWith("text/")) "UTF-8" else null, 200, "OK", mapOf(
      "Content-Security-Policy" to (if (office != null) officePolicy else "default-src https: http: data: blob:; script-src 'unsafe-inline' 'unsafe-eval' https: http: data: blob:; style-src 'unsafe-inline' https: http:; connect-src http: https: ws: wss:; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'; sandbox allow-scripts allow-same-origin"),
      "Permissions-Policy" to "camera=(), microphone=(), geolocation=()",
      "Cache-Control" to "no-store",
      "X-Content-Type-Options" to "nosniff",
      "Referrer-Policy" to "no-referrer"
    ), ByteArrayInputStream(bytes)))
  }

  private fun denied() = WebResourceResponse("text/plain", "UTF-8", 404, "Unavailable", emptyMap(), ByteArrayInputStream(byteArrayOf()))

  fun close(stopLoading: Boolean = true) {
    if (closed) return
    closed = true
    pending.values.forEach { it.complete(null) }
    if (stopLoading) browser.stopLoading()
    removeView(browser)
    browser.removeJavascriptInterface("HomerOffice")
    browser.destroy()
  }
}
