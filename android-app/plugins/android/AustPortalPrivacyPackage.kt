package dev.austai.portal

import android.webkit.WebStorage
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager

/** Register only the official browser's storage cleanup capability. */
class AustPortalPrivacyPackage : ReactPackage {
  /** @param context current React runtime @return the fixed-purpose cleanup module */
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(AustPortalPrivacyModule(context))
  /** @param context current React runtime @return no custom views */
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

/** @param context current runtime; never receives a token or caller-selected origin */
class AustPortalPrivacyModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  /** @return fixed JavaScript bridge name */
  override fun getName() = "AustPortalPrivacy"
  /** @param promise resolves after deleting the sole allowed origin; no other storage is changed */
  @ReactMethod fun clear(promise: Promise) {
    UiThreadUtil.runOnUiThread {
      WebStorage.getInstance().deleteOrigin("https://win.9xueqi.com")
      promise.resolve(null)
    }
  }
}
