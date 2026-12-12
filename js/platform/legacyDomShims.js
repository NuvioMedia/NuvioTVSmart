// DOM APIs used by the app but missing on Chromium 38/47. Kept in the legacy
// bundle only, so modern TVs do not pay for the extra checks.
(function installLegacyDomShims(window) {
  "use strict";

  var ElementProto = window.Element && window.Element.prototype;
  var NodeProto = window.Node && window.Node.prototype;

  if (window.NodeList && !window.NodeList.prototype.forEach) {
    window.NodeList.prototype.forEach = Array.prototype.forEach;
  }

  if (ElementProto && !ElementProto.matches) {
    ElementProto.matches =
      ElementProto.webkitMatchesSelector ||
      ElementProto.msMatchesSelector ||
      function () {
        return false;
      };
  }

  if (ElementProto && !ElementProto.closest) {
    ElementProto.closest = function closest(selector) {
      var node = this;
      while (node && node.nodeType === 1) {
        if (node.matches(selector)) {
          return node;
        }
        node = node.parentNode;
      }
      return null;
    };
  }

  if (NodeProto && !Object.prototype.hasOwnProperty.call(NodeProto, "isConnected")) {
    try {
      Object.defineProperty(NodeProto, "isConnected", {
        configurable: true,
        get: function isConnected() {
          return Boolean(this.ownerDocument && this.ownerDocument.documentElement.contains(this));
        }
      });
    } catch (_) {}
  }

  if (ElementProto && !ElementProto.replaceWith) {
    ElementProto.replaceWith = function replaceWith() {
      var parent = this.parentNode;
      if (!parent) {
        return;
      }
      var fragment = this.ownerDocument.createDocumentFragment();
      for (var index = 0; index < arguments.length; index += 1) {
        var value = arguments[index];
        fragment.appendChild(
          value && value.nodeType ? value : this.ownerDocument.createTextNode(String(value))
        );
      }
      parent.replaceChild(fragment, this);
    };
  }

  if (ElementProto && !ElementProto.scrollTo) {
    ElementProto.scrollTo = function scrollTo(left, top) {
      if (left && typeof left === "object") {
        if (left.left != null) this.scrollLeft = Number(left.left) || 0;
        if (left.top != null) this.scrollTop = Number(left.top) || 0;
        return;
      }
      this.scrollLeft = Number(left) || 0;
      this.scrollTop = Number(top) || 0;
    };
  }

  if (ElementProto && !ElementProto.scrollBy) {
    ElementProto.scrollBy = function scrollBy(left, top) {
      if (left && typeof left === "object") {
        this.scrollLeft += Number(left.left) || 0;
        this.scrollTop += Number(left.top) || 0;
        return;
      }
      this.scrollLeft += Number(left) || 0;
      this.scrollTop += Number(top) || 0;
    };
  }

  if (ElementProto && ElementProto.scrollIntoView) {
    var nativeScrollIntoView = ElementProto.scrollIntoView;
    ElementProto.scrollIntoView = function scrollIntoView(options) {
      if (options && typeof options === "object") {
        return nativeScrollIntoView.call(this, true);
      }
      return nativeScrollIntoView.apply(this, arguments);
    };
  }

  if (window.Blob && !window.Blob.prototype.arrayBuffer && window.FileReader) {
    window.Blob.prototype.arrayBuffer = function arrayBuffer() {
      var blob = this;
      return new Promise(function (resolve, reject) {
        var reader = new window.FileReader();
        reader.onload = function () {
          resolve(reader.result);
        };
        reader.onerror = function () {
          reject(reader.error);
        };
        reader.readAsArrayBuffer(blob);
      });
    };
  }

  if (!window.AbortSignal) {
    window.AbortSignal = function AbortSignal() {
      this.aborted = false;
      this.reason = undefined;
      this._listeners = [];
    };
    window.AbortSignal.prototype.addEventListener = function addEventListener(type, listener) {
      if (type === "abort" && typeof listener === "function") {
        this._listeners.push(listener);
      }
    };
    window.AbortSignal.prototype.removeEventListener = function removeEventListener(
      type,
      listener
    ) {
      if (type !== "abort") {
        return;
      }
      this._listeners = this._listeners.filter(function (entry) {
        return entry !== listener;
      });
    };
    window.AbortSignal.prototype.dispatchEvent = function dispatchEvent(event) {
      if (!event || event.type !== "abort") {
        return true;
      }
      this._listeners.slice().forEach(function (listener) {
        try {
          listener.call(this, event);
        } catch (_) {}
      }, this);
      return true;
    };
  }

  if (!window.AbortController) {
    window.AbortController = function AbortController() {
      this.signal = new window.AbortSignal();
    };
    window.AbortController.prototype.abort = function abort(reason) {
      if (this.signal.aborted) {
        return;
      }
      this.signal.aborted = true;
      this.signal.reason = reason;
      this.signal.dispatchEvent({ type: "abort" });
    };
  }

  // Chromium 38 has no CSS custom properties: getPropertyValue("--name") returns
  // null instead of "", and callers chain .trim() before their own fallback.
  var StyleProto = window.CSSStyleDeclaration && window.CSSStyleDeclaration.prototype;
  if (StyleProto && typeof StyleProto.getPropertyValue === "function") {
    var nativeGetPropertyValue = StyleProto.getPropertyValue;
    StyleProto.getPropertyValue = function getPropertyValue(name) {
      var value = nativeGetPropertyValue.call(this, name);
      return value == null ? "" : value;
    };
  }

  if (window.KeyboardEvent) {
    var keyNames = {
      8: "Backspace",
      13: "Enter",
      27: "Escape",
      37: "ArrowLeft",
      38: "ArrowUp",
      39: "ArrowRight",
      40: "ArrowDown",
      461: "Back",
      10009: "Back"
    };
    var keyDescriptor = Object.getOwnPropertyDescriptor(window.KeyboardEvent.prototype, "key");
    var nativeKeyGetter = keyDescriptor && keyDescriptor.get;
    try {
      Object.defineProperty(window.KeyboardEvent.prototype, "key", {
        configurable: true,
        get: function key() {
          var value = nativeKeyGetter ? nativeKeyGetter.call(this) : "";
          return value || keyNames[this.keyCode] || "";
        }
      });
    } catch (_) {}
  }
})(typeof window !== "undefined" ? window : globalThis);
