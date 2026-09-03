var zf = { exports: {} }, Yn = {};
var Rd;
function pm() {
  if (Rd) return Yn;
  Rd = 1;
  var f = /* @__PURE__ */ Symbol.for("react.transitional.element"), g = /* @__PURE__ */ Symbol.for("react.fragment");
  function S(o, R, B) {
    var X = null;
    if (B !== void 0 && (X = "" + B), R.key !== void 0 && (X = "" + R.key), "key" in R) {
      B = {};
      for (var cl in R)
        cl !== "key" && (B[cl] = R[cl]);
    } else B = R;
    return R = B.ref, {
      $$typeof: f,
      type: o,
      key: X,
      ref: R !== void 0 ? R : null,
      props: B
    };
  }
  return Yn.Fragment = g, Yn.jsx = S, Yn.jsxs = S, Yn;
}
var Cd;
function gm() {
  return Cd || (Cd = 1, zf.exports = pm()), zf.exports;
}
var h = gm(), Nf = { exports: {} }, Ln = {}, _f = { exports: {} }, Of = {};
var jd;
function bm() {
  return jd || (jd = 1, (function(f) {
    function g(E, _) {
      var q = E.length;
      E.push(_);
      l: for (; 0 < q; ) {
        var fl = q - 1 >>> 1, sl = E[fl];
        if (0 < R(sl, _))
          E[fl] = _, E[q] = sl, q = fl;
        else break l;
      }
    }
    function S(E) {
      return E.length === 0 ? null : E[0];
    }
    function o(E) {
      if (E.length === 0) return null;
      var _ = E[0], q = E.pop();
      if (q !== _) {
        E[0] = q;
        l: for (var fl = 0, sl = E.length, d = sl >>> 1; fl < d; ) {
          var z = 2 * (fl + 1) - 1, O = E[z], D = z + 1, Q = E[D];
          if (0 > R(O, q))
            D < sl && 0 > R(Q, O) ? (E[fl] = Q, E[D] = q, fl = D) : (E[fl] = O, E[z] = q, fl = z);
          else if (D < sl && 0 > R(Q, q))
            E[fl] = Q, E[D] = q, fl = D;
          else break l;
        }
      }
      return _;
    }
    function R(E, _) {
      var q = E.sortIndex - _.sortIndex;
      return q !== 0 ? q : E.id - _.id;
    }
    if (f.unstable_now = void 0, typeof performance == "object" && typeof performance.now == "function") {
      var B = performance;
      f.unstable_now = function() {
        return B.now();
      };
    } else {
      var X = Date, cl = X.now();
      f.unstable_now = function() {
        return X.now() - cl;
      };
    }
    var U = [], T = [], K = 1, j = null, hl = 3, ql = !1, Nl = !1, ul = !1, ft = !1, Dl = typeof setTimeout == "function" ? setTimeout : null, Dt = typeof clearTimeout == "function" ? clearTimeout : null, gl = typeof setImmediate < "u" ? setImmediate : null;
    function Ql(E) {
      for (var _ = S(T); _ !== null; ) {
        if (_.callback === null) o(T);
        else if (_.startTime <= E)
          o(T), _.sortIndex = _.expirationTime, g(U, _);
        else break;
        _ = S(T);
      }
    }
    function Tl(E) {
      if (ul = !1, Ql(E), !Nl)
        if (S(U) !== null)
          Nl = !0, ll || (ll = !0, zl());
        else {
          var _ = S(T);
          _ !== null && V(Tl, _.startTime - E);
        }
    }
    var ll = !1, L = -1, _l = 5, lt = -1;
    function $l() {
      return ft ? !0 : !(f.unstable_now() - lt < _l);
    }
    function Yl() {
      if (ft = !1, ll) {
        var E = f.unstable_now();
        lt = E;
        var _ = !0;
        try {
          l: {
            Nl = !1, ul && (ul = !1, Dt(L), L = -1), ql = !0;
            var q = hl;
            try {
              t: {
                for (Ql(E), j = S(U); j !== null && !(j.expirationTime > E && $l()); ) {
                  var fl = j.callback;
                  if (typeof fl == "function") {
                    j.callback = null, hl = j.priorityLevel;
                    var sl = fl(
                      j.expirationTime <= E
                    );
                    if (E = f.unstable_now(), typeof sl == "function") {
                      j.callback = sl, Ql(E), _ = !0;
                      break t;
                    }
                    j === S(U) && o(U), Ql(E);
                  } else o(U);
                  j = S(U);
                }
                if (j !== null) _ = !0;
                else {
                  var d = S(T);
                  d !== null && V(
                    Tl,
                    d.startTime - E
                  ), _ = !1;
                }
              }
              break l;
            } finally {
              j = null, hl = q, ql = !1;
            }
            _ = void 0;
          }
        } finally {
          _ ? zl() : ll = !1;
        }
      }
    }
    var zl;
    if (typeof gl == "function")
      zl = function() {
        gl(Yl);
      };
    else if (typeof MessageChannel < "u") {
      var bt = new MessageChannel(), st = bt.port2;
      bt.port1.onmessage = Yl, zl = function() {
        st.postMessage(null);
      };
    } else
      zl = function() {
        Dl(Yl, 0);
      };
    function V(E, _) {
      L = Dl(function() {
        E(f.unstable_now());
      }, _);
    }
    f.unstable_IdlePriority = 5, f.unstable_ImmediatePriority = 1, f.unstable_LowPriority = 4, f.unstable_NormalPriority = 3, f.unstable_Profiling = null, f.unstable_UserBlockingPriority = 2, f.unstable_cancelCallback = function(E) {
      E.callback = null;
    }, f.unstable_forceFrameRate = function(E) {
      0 > E || 125 < E ? console.error(
        "forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"
      ) : _l = 0 < E ? Math.floor(1e3 / E) : 5;
    }, f.unstable_getCurrentPriorityLevel = function() {
      return hl;
    }, f.unstable_next = function(E) {
      switch (hl) {
        case 1:
        case 2:
        case 3:
          var _ = 3;
          break;
        default:
          _ = hl;
      }
      var q = hl;
      hl = _;
      try {
        return E();
      } finally {
        hl = q;
      }
    }, f.unstable_requestPaint = function() {
      ft = !0;
    }, f.unstable_runWithPriority = function(E, _) {
      switch (E) {
        case 1:
        case 2:
        case 3:
        case 4:
        case 5:
          break;
        default:
          E = 3;
      }
      var q = hl;
      hl = E;
      try {
        return _();
      } finally {
        hl = q;
      }
    }, f.unstable_scheduleCallback = function(E, _, q) {
      var fl = f.unstable_now();
      switch (typeof q == "object" && q !== null ? (q = q.delay, q = typeof q == "number" && 0 < q ? fl + q : fl) : q = fl, E) {
        case 1:
          var sl = -1;
          break;
        case 2:
          sl = 250;
          break;
        case 5:
          sl = 1073741823;
          break;
        case 4:
          sl = 1e4;
          break;
        default:
          sl = 5e3;
      }
      return sl = q + sl, E = {
        id: K++,
        callback: _,
        priorityLevel: E,
        startTime: q,
        expirationTime: sl,
        sortIndex: -1
      }, q > fl ? (E.sortIndex = q, g(T, E), S(U) === null && E === S(T) && (ul ? (Dt(L), L = -1) : ul = !0, V(Tl, q - fl))) : (E.sortIndex = sl, g(U, E), Nl || ql || (Nl = !0, ll || (ll = !0, zl()))), E;
    }, f.unstable_shouldYield = $l, f.unstable_wrapCallback = function(E) {
      var _ = hl;
      return function() {
        var q = hl;
        hl = _;
        try {
          return E.apply(this, arguments);
        } finally {
          hl = q;
        }
      };
    };
  })(Of)), Of;
}
var Hd;
function Sm() {
  return Hd || (Hd = 1, _f.exports = bm()), _f.exports;
}
var Uf = { exports: {} }, Z = {};
var Bd;
function Em() {
  if (Bd) return Z;
  Bd = 1;
  var f = /* @__PURE__ */ Symbol.for("react.transitional.element"), g = /* @__PURE__ */ Symbol.for("react.portal"), S = /* @__PURE__ */ Symbol.for("react.fragment"), o = /* @__PURE__ */ Symbol.for("react.strict_mode"), R = /* @__PURE__ */ Symbol.for("react.profiler"), B = /* @__PURE__ */ Symbol.for("react.consumer"), X = /* @__PURE__ */ Symbol.for("react.context"), cl = /* @__PURE__ */ Symbol.for("react.forward_ref"), U = /* @__PURE__ */ Symbol.for("react.suspense"), T = /* @__PURE__ */ Symbol.for("react.memo"), K = /* @__PURE__ */ Symbol.for("react.lazy"), j = /* @__PURE__ */ Symbol.for("react.activity"), hl = Symbol.iterator;
  function ql(d) {
    return d === null || typeof d != "object" ? null : (d = hl && d[hl] || d["@@iterator"], typeof d == "function" ? d : null);
  }
  var Nl = {
    isMounted: function() {
      return !1;
    },
    enqueueForceUpdate: function() {
    },
    enqueueReplaceState: function() {
    },
    enqueueSetState: function() {
    }
  }, ul = Object.assign, ft = {};
  function Dl(d, z, O) {
    this.props = d, this.context = z, this.refs = ft, this.updater = O || Nl;
  }
  Dl.prototype.isReactComponent = {}, Dl.prototype.setState = function(d, z) {
    if (typeof d != "object" && typeof d != "function" && d != null)
      throw Error(
        "takes an object of state variables to update or a function which returns an object of state variables."
      );
    this.updater.enqueueSetState(this, d, z, "setState");
  }, Dl.prototype.forceUpdate = function(d) {
    this.updater.enqueueForceUpdate(this, d, "forceUpdate");
  };
  function Dt() {
  }
  Dt.prototype = Dl.prototype;
  function gl(d, z, O) {
    this.props = d, this.context = z, this.refs = ft, this.updater = O || Nl;
  }
  var Ql = gl.prototype = new Dt();
  Ql.constructor = gl, ul(Ql, Dl.prototype), Ql.isPureReactComponent = !0;
  var Tl = Array.isArray;
  function ll() {
  }
  var L = { H: null, A: null, T: null, S: null }, _l = Object.prototype.hasOwnProperty;
  function lt(d, z, O) {
    var D = O.ref;
    return {
      $$typeof: f,
      type: d,
      key: z,
      ref: D !== void 0 ? D : null,
      props: O
    };
  }
  function $l(d, z) {
    return lt(d.type, z, d.props);
  }
  function Yl(d) {
    return typeof d == "object" && d !== null && d.$$typeof === f;
  }
  function zl(d) {
    var z = { "=": "=0", ":": "=2" };
    return "$" + d.replace(/[=:]/g, function(O) {
      return z[O];
    });
  }
  var bt = /\/+/g;
  function st(d, z) {
    return typeof d == "object" && d !== null && d.key != null ? zl("" + d.key) : z.toString(36);
  }
  function V(d) {
    switch (d.status) {
      case "fulfilled":
        return d.value;
      case "rejected":
        throw d.reason;
      default:
        switch (typeof d.status == "string" ? d.then(ll, ll) : (d.status = "pending", d.then(
          function(z) {
            d.status === "pending" && (d.status = "fulfilled", d.value = z);
          },
          function(z) {
            d.status === "pending" && (d.status = "rejected", d.reason = z);
          }
        )), d.status) {
          case "fulfilled":
            return d.value;
          case "rejected":
            throw d.reason;
        }
    }
    throw d;
  }
  function E(d, z, O, D, Q) {
    var k = typeof d;
    (k === "undefined" || k === "boolean") && (d = null);
    var tl = !1;
    if (d === null) tl = !0;
    else
      switch (k) {
        case "bigint":
        case "string":
        case "number":
          tl = !0;
          break;
        case "object":
          switch (d.$$typeof) {
            case f:
            case g:
              tl = !0;
              break;
            case K:
              return tl = d._init, E(
                tl(d._payload),
                z,
                O,
                D,
                Q
              );
          }
      }
    if (tl)
      return Q = Q(d), tl = D === "" ? "." + st(d, 0) : D, Tl(Q) ? (O = "", tl != null && (O = tl.replace(bt, "$&/") + "/"), E(Q, z, O, "", function(ua) {
        return ua;
      })) : Q != null && (Yl(Q) && (Q = $l(
        Q,
        O + (Q.key == null || d && d.key === Q.key ? "" : ("" + Q.key).replace(
          bt,
          "$&/"
        ) + "/") + tl
      )), z.push(Q)), 1;
    tl = 0;
    var xl = D === "" ? "." : D + ":";
    if (Tl(d))
      for (var ml = 0; ml < d.length; ml++)
        D = d[ml], k = xl + st(D, ml), tl += E(
          D,
          z,
          O,
          k,
          Q
        );
    else if (ml = ql(d), typeof ml == "function")
      for (d = ml.call(d), ml = 0; !(D = d.next()).done; )
        D = D.value, k = xl + st(D, ml++), tl += E(
          D,
          z,
          O,
          k,
          Q
        );
    else if (k === "object") {
      if (typeof d.then == "function")
        return E(
          V(d),
          z,
          O,
          D,
          Q
        );
      throw z = String(d), Error(
        "Objects are not valid as a React child (found: " + (z === "[object Object]" ? "object with keys {" + Object.keys(d).join(", ") + "}" : z) + "). If you meant to render a collection of children, use an array instead."
      );
    }
    return tl;
  }
  function _(d, z, O) {
    if (d == null) return d;
    var D = [], Q = 0;
    return E(d, D, "", "", function(k) {
      return z.call(O, k, Q++);
    }), D;
  }
  function q(d) {
    if (d._status === -1) {
      var z = d._result;
      z = z(), z.then(
        function(O) {
          (d._status === 0 || d._status === -1) && (d._status = 1, d._result = O);
        },
        function(O) {
          (d._status === 0 || d._status === -1) && (d._status = 2, d._result = O);
        }
      ), d._status === -1 && (d._status = 0, d._result = z);
    }
    if (d._status === 1) return d._result.default;
    throw d._result;
  }
  var fl = typeof reportError == "function" ? reportError : function(d) {
    if (typeof window == "object" && typeof window.ErrorEvent == "function") {
      var z = new window.ErrorEvent("error", {
        bubbles: !0,
        cancelable: !0,
        message: typeof d == "object" && d !== null && typeof d.message == "string" ? String(d.message) : String(d),
        error: d
      });
      if (!window.dispatchEvent(z)) return;
    } else if (typeof process == "object" && typeof process.emit == "function") {
      process.emit("uncaughtException", d);
      return;
    }
    console.error(d);
  }, sl = {
    map: _,
    forEach: function(d, z, O) {
      _(
        d,
        function() {
          z.apply(this, arguments);
        },
        O
      );
    },
    count: function(d) {
      var z = 0;
      return _(d, function() {
        z++;
      }), z;
    },
    toArray: function(d) {
      return _(d, function(z) {
        return z;
      }) || [];
    },
    only: function(d) {
      if (!Yl(d))
        throw Error(
          "React.Children.only expected to receive a single React element child."
        );
      return d;
    }
  };
  return Z.Activity = j, Z.Children = sl, Z.Component = Dl, Z.Fragment = S, Z.Profiler = R, Z.PureComponent = gl, Z.StrictMode = o, Z.Suspense = U, Z.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE = L, Z.__COMPILER_RUNTIME = {
    __proto__: null,
    c: function(d) {
      return L.H.useMemoCache(d);
    }
  }, Z.cache = function(d) {
    return function() {
      return d.apply(null, arguments);
    };
  }, Z.cacheSignal = function() {
    return null;
  }, Z.cloneElement = function(d, z, O) {
    if (d == null)
      throw Error(
        "The argument must be a React element, but you passed " + d + "."
      );
    var D = ul({}, d.props), Q = d.key;
    if (z != null)
      for (k in z.key !== void 0 && (Q = "" + z.key), z)
        !_l.call(z, k) || k === "key" || k === "__self" || k === "__source" || k === "ref" && z.ref === void 0 || (D[k] = z[k]);
    var k = arguments.length - 2;
    if (k === 1) D.children = O;
    else if (1 < k) {
      for (var tl = Array(k), xl = 0; xl < k; xl++)
        tl[xl] = arguments[xl + 2];
      D.children = tl;
    }
    return lt(d.type, Q, D);
  }, Z.createContext = function(d) {
    return d = {
      $$typeof: X,
      _currentValue: d,
      _currentValue2: d,
      _threadCount: 0,
      Provider: null,
      Consumer: null
    }, d.Provider = d, d.Consumer = {
      $$typeof: B,
      _context: d
    }, d;
  }, Z.createElement = function(d, z, O) {
    var D, Q = {}, k = null;
    if (z != null)
      for (D in z.key !== void 0 && (k = "" + z.key), z)
        _l.call(z, D) && D !== "key" && D !== "__self" && D !== "__source" && (Q[D] = z[D]);
    var tl = arguments.length - 2;
    if (tl === 1) Q.children = O;
    else if (1 < tl) {
      for (var xl = Array(tl), ml = 0; ml < tl; ml++)
        xl[ml] = arguments[ml + 2];
      Q.children = xl;
    }
    if (d && d.defaultProps)
      for (D in tl = d.defaultProps, tl)
        Q[D] === void 0 && (Q[D] = tl[D]);
    return lt(d, k, Q);
  }, Z.createRef = function() {
    return { current: null };
  }, Z.forwardRef = function(d) {
    return { $$typeof: cl, render: d };
  }, Z.isValidElement = Yl, Z.lazy = function(d) {
    return {
      $$typeof: K,
      _payload: { _status: -1, _result: d },
      _init: q
    };
  }, Z.memo = function(d, z) {
    return {
      $$typeof: T,
      type: d,
      compare: z === void 0 ? null : z
    };
  }, Z.startTransition = function(d) {
    var z = L.T, O = {};
    L.T = O;
    try {
      var D = d(), Q = L.S;
      Q !== null && Q(O, D), typeof D == "object" && D !== null && typeof D.then == "function" && D.then(ll, fl);
    } catch (k) {
      fl(k);
    } finally {
      z !== null && O.types !== null && (z.types = O.types), L.T = z;
    }
  }, Z.unstable_useCacheRefresh = function() {
    return L.H.useCacheRefresh();
  }, Z.use = function(d) {
    return L.H.use(d);
  }, Z.useActionState = function(d, z, O) {
    return L.H.useActionState(d, z, O);
  }, Z.useCallback = function(d, z) {
    return L.H.useCallback(d, z);
  }, Z.useContext = function(d) {
    return L.H.useContext(d);
  }, Z.useDebugValue = function() {
  }, Z.useDeferredValue = function(d, z) {
    return L.H.useDeferredValue(d, z);
  }, Z.useEffect = function(d, z) {
    return L.H.useEffect(d, z);
  }, Z.useEffectEvent = function(d) {
    return L.H.useEffectEvent(d);
  }, Z.useId = function() {
    return L.H.useId();
  }, Z.useImperativeHandle = function(d, z, O) {
    return L.H.useImperativeHandle(d, z, O);
  }, Z.useInsertionEffect = function(d, z) {
    return L.H.useInsertionEffect(d, z);
  }, Z.useLayoutEffect = function(d, z) {
    return L.H.useLayoutEffect(d, z);
  }, Z.useMemo = function(d, z) {
    return L.H.useMemo(d, z);
  }, Z.useOptimistic = function(d, z) {
    return L.H.useOptimistic(d, z);
  }, Z.useReducer = function(d, z, O) {
    return L.H.useReducer(d, z, O);
  }, Z.useRef = function(d) {
    return L.H.useRef(d);
  }, Z.useState = function(d) {
    return L.H.useState(d);
  }, Z.useSyncExternalStore = function(d, z, O) {
    return L.H.useSyncExternalStore(
      d,
      z,
      O
    );
  }, Z.useTransition = function() {
    return L.H.useTransition();
  }, Z.version = "19.2.3", Z;
}
var qd;
function Rf() {
  return qd || (qd = 1, Uf.exports = Em()), Uf.exports;
}
var Df = { exports: {} }, Fl = {};
var Yd;
function xm() {
  if (Yd) return Fl;
  Yd = 1;
  var f = Rf();
  function g(U) {
    var T = "https://react.dev/errors/" + U;
    if (1 < arguments.length) {
      T += "?args[]=" + encodeURIComponent(arguments[1]);
      for (var K = 2; K < arguments.length; K++)
        T += "&args[]=" + encodeURIComponent(arguments[K]);
    }
    return "Minified React error #" + U + "; visit " + T + " for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";
  }
  function S() {
  }
  var o = {
    d: {
      f: S,
      r: function() {
        throw Error(g(522));
      },
      D: S,
      C: S,
      L: S,
      m: S,
      X: S,
      S,
      M: S
    },
    p: 0,
    findDOMNode: null
  }, R = /* @__PURE__ */ Symbol.for("react.portal");
  function B(U, T, K) {
    var j = 3 < arguments.length && arguments[3] !== void 0 ? arguments[3] : null;
    return {
      $$typeof: R,
      key: j == null ? null : "" + j,
      children: U,
      containerInfo: T,
      implementation: K
    };
  }
  var X = f.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  function cl(U, T) {
    if (U === "font") return "";
    if (typeof T == "string")
      return T === "use-credentials" ? T : "";
  }
  return Fl.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE = o, Fl.createPortal = function(U, T) {
    var K = 2 < arguments.length && arguments[2] !== void 0 ? arguments[2] : null;
    if (!T || T.nodeType !== 1 && T.nodeType !== 9 && T.nodeType !== 11)
      throw Error(g(299));
    return B(U, T, null, K);
  }, Fl.flushSync = function(U) {
    var T = X.T, K = o.p;
    try {
      if (X.T = null, o.p = 2, U) return U();
    } finally {
      X.T = T, o.p = K, o.d.f();
    }
  }, Fl.preconnect = function(U, T) {
    typeof U == "string" && (T ? (T = T.crossOrigin, T = typeof T == "string" ? T === "use-credentials" ? T : "" : void 0) : T = null, o.d.C(U, T));
  }, Fl.prefetchDNS = function(U) {
    typeof U == "string" && o.d.D(U);
  }, Fl.preinit = function(U, T) {
    if (typeof U == "string" && T && typeof T.as == "string") {
      var K = T.as, j = cl(K, T.crossOrigin), hl = typeof T.integrity == "string" ? T.integrity : void 0, ql = typeof T.fetchPriority == "string" ? T.fetchPriority : void 0;
      K === "style" ? o.d.S(
        U,
        typeof T.precedence == "string" ? T.precedence : void 0,
        {
          crossOrigin: j,
          integrity: hl,
          fetchPriority: ql
        }
      ) : K === "script" && o.d.X(U, {
        crossOrigin: j,
        integrity: hl,
        fetchPriority: ql,
        nonce: typeof T.nonce == "string" ? T.nonce : void 0
      });
    }
  }, Fl.preinitModule = function(U, T) {
    if (typeof U == "string")
      if (typeof T == "object" && T !== null) {
        if (T.as == null || T.as === "script") {
          var K = cl(
            T.as,
            T.crossOrigin
          );
          o.d.M(U, {
            crossOrigin: K,
            integrity: typeof T.integrity == "string" ? T.integrity : void 0,
            nonce: typeof T.nonce == "string" ? T.nonce : void 0
          });
        }
      } else T == null && o.d.M(U);
  }, Fl.preload = function(U, T) {
    if (typeof U == "string" && typeof T == "object" && T !== null && typeof T.as == "string") {
      var K = T.as, j = cl(K, T.crossOrigin);
      o.d.L(U, K, {
        crossOrigin: j,
        integrity: typeof T.integrity == "string" ? T.integrity : void 0,
        nonce: typeof T.nonce == "string" ? T.nonce : void 0,
        type: typeof T.type == "string" ? T.type : void 0,
        fetchPriority: typeof T.fetchPriority == "string" ? T.fetchPriority : void 0,
        referrerPolicy: typeof T.referrerPolicy == "string" ? T.referrerPolicy : void 0,
        imageSrcSet: typeof T.imageSrcSet == "string" ? T.imageSrcSet : void 0,
        imageSizes: typeof T.imageSizes == "string" ? T.imageSizes : void 0,
        media: typeof T.media == "string" ? T.media : void 0
      });
    }
  }, Fl.preloadModule = function(U, T) {
    if (typeof U == "string")
      if (T) {
        var K = cl(T.as, T.crossOrigin);
        o.d.m(U, {
          as: typeof T.as == "string" && T.as !== "script" ? T.as : void 0,
          crossOrigin: K,
          integrity: typeof T.integrity == "string" ? T.integrity : void 0
        });
      } else o.d.m(U);
  }, Fl.requestFormReset = function(U) {
    o.d.r(U);
  }, Fl.unstable_batchedUpdates = function(U, T) {
    return U(T);
  }, Fl.useFormState = function(U, T, K) {
    return X.H.useFormState(U, T, K);
  }, Fl.useFormStatus = function() {
    return X.H.useHostTransitionStatus();
  }, Fl.version = "19.2.3", Fl;
}
var Ld;
function Am() {
  if (Ld) return Df.exports;
  Ld = 1;
  function f() {
    if (!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ > "u" || typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE != "function"))
      try {
        __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(f);
      } catch (g) {
        console.error(g);
      }
  }
  return f(), Df.exports = xm(), Df.exports;
}
var Gd;
function Tm() {
  if (Gd) return Ln;
  Gd = 1;
  var f = Sm(), g = Rf(), S = Am();
  function o(l) {
    var t = "https://react.dev/errors/" + l;
    if (1 < arguments.length) {
      t += "?args[]=" + encodeURIComponent(arguments[1]);
      for (var a = 2; a < arguments.length; a++)
        t += "&args[]=" + encodeURIComponent(arguments[a]);
    }
    return "Minified React error #" + l + "; visit " + t + " for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";
  }
  function R(l) {
    return !(!l || l.nodeType !== 1 && l.nodeType !== 9 && l.nodeType !== 11);
  }
  function B(l) {
    var t = l, a = l;
    if (l.alternate) for (; t.return; ) t = t.return;
    else {
      l = t;
      do
        t = l, (t.flags & 4098) !== 0 && (a = t.return), l = t.return;
      while (l);
    }
    return t.tag === 3 ? a : null;
  }
  function X(l) {
    if (l.tag === 13) {
      var t = l.memoizedState;
      if (t === null && (l = l.alternate, l !== null && (t = l.memoizedState)), t !== null) return t.dehydrated;
    }
    return null;
  }
  function cl(l) {
    if (l.tag === 31) {
      var t = l.memoizedState;
      if (t === null && (l = l.alternate, l !== null && (t = l.memoizedState)), t !== null) return t.dehydrated;
    }
    return null;
  }
  function U(l) {
    if (B(l) !== l)
      throw Error(o(188));
  }
  function T(l) {
    var t = l.alternate;
    if (!t) {
      if (t = B(l), t === null) throw Error(o(188));
      return t !== l ? null : l;
    }
    for (var a = l, e = t; ; ) {
      var n = a.return;
      if (n === null) break;
      var u = n.alternate;
      if (u === null) {
        if (e = n.return, e !== null) {
          a = e;
          continue;
        }
        break;
      }
      if (n.child === u.child) {
        for (u = n.child; u; ) {
          if (u === a) return U(n), l;
          if (u === e) return U(n), t;
          u = u.sibling;
        }
        throw Error(o(188));
      }
      if (a.return !== e.return) a = n, e = u;
      else {
        for (var i = !1, c = n.child; c; ) {
          if (c === a) {
            i = !0, a = n, e = u;
            break;
          }
          if (c === e) {
            i = !0, e = n, a = u;
            break;
          }
          c = c.sibling;
        }
        if (!i) {
          for (c = u.child; c; ) {
            if (c === a) {
              i = !0, a = u, e = n;
              break;
            }
            if (c === e) {
              i = !0, e = u, a = n;
              break;
            }
            c = c.sibling;
          }
          if (!i) throw Error(o(189));
        }
      }
      if (a.alternate !== e) throw Error(o(190));
    }
    if (a.tag !== 3) throw Error(o(188));
    return a.stateNode.current === a ? l : t;
  }
  function K(l) {
    var t = l.tag;
    if (t === 5 || t === 26 || t === 27 || t === 6) return l;
    for (l = l.child; l !== null; ) {
      if (t = K(l), t !== null) return t;
      l = l.sibling;
    }
    return null;
  }
  var j = Object.assign, hl = /* @__PURE__ */ Symbol.for("react.element"), ql = /* @__PURE__ */ Symbol.for("react.transitional.element"), Nl = /* @__PURE__ */ Symbol.for("react.portal"), ul = /* @__PURE__ */ Symbol.for("react.fragment"), ft = /* @__PURE__ */ Symbol.for("react.strict_mode"), Dl = /* @__PURE__ */ Symbol.for("react.profiler"), Dt = /* @__PURE__ */ Symbol.for("react.consumer"), gl = /* @__PURE__ */ Symbol.for("react.context"), Ql = /* @__PURE__ */ Symbol.for("react.forward_ref"), Tl = /* @__PURE__ */ Symbol.for("react.suspense"), ll = /* @__PURE__ */ Symbol.for("react.suspense_list"), L = /* @__PURE__ */ Symbol.for("react.memo"), _l = /* @__PURE__ */ Symbol.for("react.lazy"), lt = /* @__PURE__ */ Symbol.for("react.activity"), $l = /* @__PURE__ */ Symbol.for("react.memo_cache_sentinel"), Yl = Symbol.iterator;
  function zl(l) {
    return l === null || typeof l != "object" ? null : (l = Yl && l[Yl] || l["@@iterator"], typeof l == "function" ? l : null);
  }
  var bt = /* @__PURE__ */ Symbol.for("react.client.reference");
  function st(l) {
    if (l == null) return null;
    if (typeof l == "function")
      return l.$$typeof === bt ? null : l.displayName || l.name || null;
    if (typeof l == "string") return l;
    switch (l) {
      case ul:
        return "Fragment";
      case Dl:
        return "Profiler";
      case ft:
        return "StrictMode";
      case Tl:
        return "Suspense";
      case ll:
        return "SuspenseList";
      case lt:
        return "Activity";
    }
    if (typeof l == "object")
      switch (l.$$typeof) {
        case Nl:
          return "Portal";
        case gl:
          return l.displayName || "Context";
        case Dt:
          return (l._context.displayName || "Context") + ".Consumer";
        case Ql:
          var t = l.render;
          return l = l.displayName, l || (l = t.displayName || t.name || "", l = l !== "" ? "ForwardRef(" + l + ")" : "ForwardRef"), l;
        case L:
          return t = l.displayName || null, t !== null ? t : st(l.type) || "Memo";
        case _l:
          t = l._payload, l = l._init;
          try {
            return st(l(t));
          } catch {
          }
      }
    return null;
  }
  var V = Array.isArray, E = g.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE, _ = S.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE, q = {
    pending: !1,
    data: null,
    method: null,
    action: null
  }, fl = [], sl = -1;
  function d(l) {
    return { current: l };
  }
  function z(l) {
    0 > sl || (l.current = fl[sl], fl[sl] = null, sl--);
  }
  function O(l, t) {
    sl++, fl[sl] = l.current, l.current = t;
  }
  var D = d(null), Q = d(null), k = d(null), tl = d(null);
  function xl(l, t) {
    switch (O(k, t), O(Q, l), O(D, null), t.nodeType) {
      case 9:
      case 11:
        l = (l = t.documentElement) && (l = l.namespaceURI) ? td(l) : 0;
        break;
      default:
        if (l = t.tagName, t = t.namespaceURI)
          t = td(t), l = ad(t, l);
        else
          switch (l) {
            case "svg":
              l = 1;
              break;
            case "math":
              l = 2;
              break;
            default:
              l = 0;
          }
    }
    z(D), O(D, l);
  }
  function ml() {
    z(D), z(Q), z(k);
  }
  function ua(l) {
    l.memoizedState !== null && O(tl, l);
    var t = D.current, a = ad(t, l.type);
    t !== a && (O(Q, l), O(D, a));
  }
  function Fa(l) {
    Q.current === l && (z(D), z(Q)), tl.current === l && (z(tl), jn._currentValue = q);
  }
  var Ma, Ia;
  function Mt(l) {
    if (Ma === void 0)
      try {
        throw Error();
      } catch (a) {
        var t = a.stack.trim().match(/\n( *(at )?)/);
        Ma = t && t[1] || "", Ia = -1 < a.stack.indexOf(`
    at`) ? " (<anonymous>)" : -1 < a.stack.indexOf("@") ? "@unknown:0:0" : "";
      }
    return `
` + Ma + l + Ia;
  }
  var Pa = !1;
  function le(l, t) {
    if (!l || Pa) return "";
    Pa = !0;
    var a = Error.prepareStackTrace;
    Error.prepareStackTrace = void 0;
    try {
      var e = {
        DetermineComponentFrameRoot: function() {
          try {
            if (t) {
              var N = function() {
                throw Error();
              };
              if (Object.defineProperty(N.prototype, "props", {
                set: function() {
                  throw Error();
                }
              }), typeof Reflect == "object" && Reflect.construct) {
                try {
                  Reflect.construct(N, []);
                } catch (b) {
                  var p = b;
                }
                Reflect.construct(l, [], N);
              } else {
                try {
                  N.call();
                } catch (b) {
                  p = b;
                }
                l.call(N.prototype);
              }
            } else {
              try {
                throw Error();
              } catch (b) {
                p = b;
              }
              (N = l()) && typeof N.catch == "function" && N.catch(function() {
              });
            }
          } catch (b) {
            if (b && p && typeof b.stack == "string")
              return [b.stack, p.stack];
          }
          return [null, null];
        }
      };
      e.DetermineComponentFrameRoot.displayName = "DetermineComponentFrameRoot";
      var n = Object.getOwnPropertyDescriptor(
        e.DetermineComponentFrameRoot,
        "name"
      );
      n && n.configurable && Object.defineProperty(
        e.DetermineComponentFrameRoot,
        "name",
        { value: "DetermineComponentFrameRoot" }
      );
      var u = e.DetermineComponentFrameRoot(), i = u[0], c = u[1];
      if (i && c) {
        var s = i.split(`
`), y = c.split(`
`);
        for (n = e = 0; e < s.length && !s[e].includes("DetermineComponentFrameRoot"); )
          e++;
        for (; n < y.length && !y[n].includes(
          "DetermineComponentFrameRoot"
        ); )
          n++;
        if (e === s.length || n === y.length)
          for (e = s.length - 1, n = y.length - 1; 1 <= e && 0 <= n && s[e] !== y[n]; )
            n--;
        for (; 1 <= e && 0 <= n; e--, n--)
          if (s[e] !== y[n]) {
            if (e !== 1 || n !== 1)
              do
                if (e--, n--, 0 > n || s[e] !== y[n]) {
                  var x = `
` + s[e].replace(" at new ", " at ");
                  return l.displayName && x.includes("<anonymous>") && (x = x.replace("<anonymous>", l.displayName)), x;
                }
              while (1 <= e && 0 <= n);
            break;
          }
      }
    } finally {
      Pa = !1, Error.prepareStackTrace = a;
    }
    return (a = l ? l.displayName || l.name : "") ? Mt(a) : "";
  }
  function oi(l, t) {
    switch (l.tag) {
      case 26:
      case 27:
      case 5:
        return Mt(l.type);
      case 16:
        return Mt("Lazy");
      case 13:
        return l.child !== t && t !== null ? Mt("Suspense Fallback") : Mt("Suspense");
      case 19:
        return Mt("SuspenseList");
      case 0:
      case 15:
        return le(l.type, !1);
      case 11:
        return le(l.type.render, !1);
      case 1:
        return le(l.type, !0);
      case 31:
        return Mt("Activity");
      default:
        return "";
    }
  }
  function Qn(l) {
    try {
      var t = "", a = null;
      do
        t += oi(l, a), a = l, l = l.return;
      while (l);
      return t;
    } catch (e) {
      return `
Error generating stack: ` + e.message + `
` + e.stack;
    }
  }
  var Xe = Object.prototype.hasOwnProperty, Lt = f.unstable_scheduleCallback, Qe = f.unstable_cancelCallback, Ze = f.unstable_shouldYield, G = f.unstable_requestPaint, Zl = f.unstable_now, ri = f.unstable_getCurrentPriorityLevel, Ve = f.unstable_ImmediatePriority, Zn = f.unstable_UserBlockingPriority, Vn = f.unstable_NormalPriority, Id = f.unstable_LowPriority, jf = f.unstable_IdlePriority, Pd = f.log, l0 = f.unstable_setDisableYieldValue, Ke = null, ot = null;
  function ia(l) {
    if (typeof Pd == "function" && l0(l), ot && typeof ot.setStrictMode == "function")
      try {
        ot.setStrictMode(Ke, l);
      } catch {
      }
  }
  var rt = Math.clz32 ? Math.clz32 : e0, t0 = Math.log, a0 = Math.LN2;
  function e0(l) {
    return l >>>= 0, l === 0 ? 32 : 31 - (t0(l) / a0 | 0) | 0;
  }
  var Kn = 256, wn = 262144, Jn = 4194304;
  function Ra(l) {
    var t = l & 42;
    if (t !== 0) return t;
    switch (l & -l) {
      case 1:
        return 1;
      case 2:
        return 2;
      case 4:
        return 4;
      case 8:
        return 8;
      case 16:
        return 16;
      case 32:
        return 32;
      case 64:
        return 64;
      case 128:
        return 128;
      case 256:
      case 512:
      case 1024:
      case 2048:
      case 4096:
      case 8192:
      case 16384:
      case 32768:
      case 65536:
      case 131072:
        return l & 261888;
      case 262144:
      case 524288:
      case 1048576:
      case 2097152:
        return l & 3932160;
      case 4194304:
      case 8388608:
      case 16777216:
      case 33554432:
        return l & 62914560;
      case 67108864:
        return 67108864;
      case 134217728:
        return 134217728;
      case 268435456:
        return 268435456;
      case 536870912:
        return 536870912;
      case 1073741824:
        return 0;
      default:
        return l;
    }
  }
  function kn(l, t, a) {
    var e = l.pendingLanes;
    if (e === 0) return 0;
    var n = 0, u = l.suspendedLanes, i = l.pingedLanes;
    l = l.warmLanes;
    var c = e & 134217727;
    return c !== 0 ? (e = c & ~u, e !== 0 ? n = Ra(e) : (i &= c, i !== 0 ? n = Ra(i) : a || (a = c & ~l, a !== 0 && (n = Ra(a))))) : (c = e & ~u, c !== 0 ? n = Ra(c) : i !== 0 ? n = Ra(i) : a || (a = e & ~l, a !== 0 && (n = Ra(a)))), n === 0 ? 0 : t !== 0 && t !== n && (t & u) === 0 && (u = n & -n, a = t & -t, u >= a || u === 32 && (a & 4194048) !== 0) ? t : n;
  }
  function we(l, t) {
    return (l.pendingLanes & ~(l.suspendedLanes & ~l.pingedLanes) & t) === 0;
  }
  function n0(l, t) {
    switch (l) {
      case 1:
      case 2:
      case 4:
      case 8:
      case 64:
        return t + 250;
      case 16:
      case 32:
      case 128:
      case 256:
      case 512:
      case 1024:
      case 2048:
      case 4096:
      case 8192:
      case 16384:
      case 32768:
      case 65536:
      case 131072:
      case 262144:
      case 524288:
      case 1048576:
      case 2097152:
        return t + 5e3;
      case 4194304:
      case 8388608:
      case 16777216:
      case 33554432:
        return -1;
      case 67108864:
      case 134217728:
      case 268435456:
      case 536870912:
      case 1073741824:
        return -1;
      default:
        return -1;
    }
  }
  function Hf() {
    var l = Jn;
    return Jn <<= 1, (Jn & 62914560) === 0 && (Jn = 4194304), l;
  }
  function di(l) {
    for (var t = [], a = 0; 31 > a; a++) t.push(l);
    return t;
  }
  function Je(l, t) {
    l.pendingLanes |= t, t !== 268435456 && (l.suspendedLanes = 0, l.pingedLanes = 0, l.warmLanes = 0);
  }
  function u0(l, t, a, e, n, u) {
    var i = l.pendingLanes;
    l.pendingLanes = a, l.suspendedLanes = 0, l.pingedLanes = 0, l.warmLanes = 0, l.expiredLanes &= a, l.entangledLanes &= a, l.errorRecoveryDisabledLanes &= a, l.shellSuspendCounter = 0;
    var c = l.entanglements, s = l.expirationTimes, y = l.hiddenUpdates;
    for (a = i & ~a; 0 < a; ) {
      var x = 31 - rt(a), N = 1 << x;
      c[x] = 0, s[x] = -1;
      var p = y[x];
      if (p !== null)
        for (y[x] = null, x = 0; x < p.length; x++) {
          var b = p[x];
          b !== null && (b.lane &= -536870913);
        }
      a &= ~N;
    }
    e !== 0 && Bf(l, e, 0), u !== 0 && n === 0 && l.tag !== 0 && (l.suspendedLanes |= u & ~(i & ~t));
  }
  function Bf(l, t, a) {
    l.pendingLanes |= t, l.suspendedLanes &= ~t;
    var e = 31 - rt(t);
    l.entangledLanes |= t, l.entanglements[e] = l.entanglements[e] | 1073741824 | a & 261930;
  }
  function qf(l, t) {
    var a = l.entangledLanes |= t;
    for (l = l.entanglements; a; ) {
      var e = 31 - rt(a), n = 1 << e;
      n & t | l[e] & t && (l[e] |= t), a &= ~n;
    }
  }
  function Yf(l, t) {
    var a = t & -t;
    return a = (a & 42) !== 0 ? 1 : hi(a), (a & (l.suspendedLanes | t)) !== 0 ? 0 : a;
  }
  function hi(l) {
    switch (l) {
      case 2:
        l = 1;
        break;
      case 8:
        l = 4;
        break;
      case 32:
        l = 16;
        break;
      case 256:
      case 512:
      case 1024:
      case 2048:
      case 4096:
      case 8192:
      case 16384:
      case 32768:
      case 65536:
      case 131072:
      case 262144:
      case 524288:
      case 1048576:
      case 2097152:
      case 4194304:
      case 8388608:
      case 16777216:
      case 33554432:
        l = 128;
        break;
      case 268435456:
        l = 134217728;
        break;
      default:
        l = 0;
    }
    return l;
  }
  function mi(l) {
    return l &= -l, 2 < l ? 8 < l ? (l & 134217727) !== 0 ? 32 : 268435456 : 8 : 2;
  }
  function Lf() {
    var l = _.p;
    return l !== 0 ? l : (l = window.event, l === void 0 ? 32 : zd(l.type));
  }
  function Gf(l, t) {
    var a = _.p;
    try {
      return _.p = l, t();
    } finally {
      _.p = a;
    }
  }
  var ca = Math.random().toString(36).slice(2), Vl = "__reactFiber$" + ca, tt = "__reactProps$" + ca, te = "__reactContainer$" + ca, vi = "__reactEvents$" + ca, i0 = "__reactListeners$" + ca, c0 = "__reactHandles$" + ca, Xf = "__reactResources$" + ca, ke = "__reactMarker$" + ca;
  function yi(l) {
    delete l[Vl], delete l[tt], delete l[vi], delete l[i0], delete l[c0];
  }
  function ae(l) {
    var t = l[Vl];
    if (t) return t;
    for (var a = l.parentNode; a; ) {
      if (t = a[te] || a[Vl]) {
        if (a = t.alternate, t.child !== null || a !== null && a.child !== null)
          for (l = sd(l); l !== null; ) {
            if (a = l[Vl]) return a;
            l = sd(l);
          }
        return t;
      }
      l = a, a = l.parentNode;
    }
    return null;
  }
  function ee(l) {
    if (l = l[Vl] || l[te]) {
      var t = l.tag;
      if (t === 5 || t === 6 || t === 13 || t === 31 || t === 26 || t === 27 || t === 3)
        return l;
    }
    return null;
  }
  function We(l) {
    var t = l.tag;
    if (t === 5 || t === 26 || t === 27 || t === 6) return l.stateNode;
    throw Error(o(33));
  }
  function ne(l) {
    var t = l[Xf];
    return t || (t = l[Xf] = { hoistableStyles: /* @__PURE__ */ new Map(), hoistableScripts: /* @__PURE__ */ new Map() }), t;
  }
  function Gl(l) {
    l[ke] = !0;
  }
  var Qf = /* @__PURE__ */ new Set(), Zf = {};
  function Ca(l, t) {
    ue(l, t), ue(l + "Capture", t);
  }
  function ue(l, t) {
    for (Zf[l] = t, l = 0; l < t.length; l++)
      Qf.add(t[l]);
  }
  var f0 = RegExp(
    "^[:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD][:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]*$"
  ), Vf = {}, Kf = {};
  function s0(l) {
    return Xe.call(Kf, l) ? !0 : Xe.call(Vf, l) ? !1 : f0.test(l) ? Kf[l] = !0 : (Vf[l] = !0, !1);
  }
  function Wn(l, t, a) {
    if (s0(t))
      if (a === null) l.removeAttribute(t);
      else {
        switch (typeof a) {
          case "undefined":
          case "function":
          case "symbol":
            l.removeAttribute(t);
            return;
          case "boolean":
            var e = t.toLowerCase().slice(0, 5);
            if (e !== "data-" && e !== "aria-") {
              l.removeAttribute(t);
              return;
            }
        }
        l.setAttribute(t, "" + a);
      }
  }
  function $n(l, t, a) {
    if (a === null) l.removeAttribute(t);
    else {
      switch (typeof a) {
        case "undefined":
        case "function":
        case "symbol":
        case "boolean":
          l.removeAttribute(t);
          return;
      }
      l.setAttribute(t, "" + a);
    }
  }
  function Gt(l, t, a, e) {
    if (e === null) l.removeAttribute(a);
    else {
      switch (typeof e) {
        case "undefined":
        case "function":
        case "symbol":
        case "boolean":
          l.removeAttribute(a);
          return;
      }
      l.setAttributeNS(t, a, "" + e);
    }
  }
  function St(l) {
    switch (typeof l) {
      case "bigint":
      case "boolean":
      case "number":
      case "string":
      case "undefined":
        return l;
      case "object":
        return l;
      default:
        return "";
    }
  }
  function wf(l) {
    var t = l.type;
    return (l = l.nodeName) && l.toLowerCase() === "input" && (t === "checkbox" || t === "radio");
  }
  function o0(l, t, a) {
    var e = Object.getOwnPropertyDescriptor(
      l.constructor.prototype,
      t
    );
    if (!l.hasOwnProperty(t) && typeof e < "u" && typeof e.get == "function" && typeof e.set == "function") {
      var n = e.get, u = e.set;
      return Object.defineProperty(l, t, {
        configurable: !0,
        get: function() {
          return n.call(this);
        },
        set: function(i) {
          a = "" + i, u.call(this, i);
        }
      }), Object.defineProperty(l, t, {
        enumerable: e.enumerable
      }), {
        getValue: function() {
          return a;
        },
        setValue: function(i) {
          a = "" + i;
        },
        stopTracking: function() {
          l._valueTracker = null, delete l[t];
        }
      };
    }
  }
  function pi(l) {
    if (!l._valueTracker) {
      var t = wf(l) ? "checked" : "value";
      l._valueTracker = o0(
        l,
        t,
        "" + l[t]
      );
    }
  }
  function Jf(l) {
    if (!l) return !1;
    var t = l._valueTracker;
    if (!t) return !0;
    var a = t.getValue(), e = "";
    return l && (e = wf(l) ? l.checked ? "true" : "false" : l.value), l = e, l !== a ? (t.setValue(l), !0) : !1;
  }
  function Fn(l) {
    if (l = l || (typeof document < "u" ? document : void 0), typeof l > "u") return null;
    try {
      return l.activeElement || l.body;
    } catch {
      return l.body;
    }
  }
  var r0 = /[\n"\\]/g;
  function Et(l) {
    return l.replace(
      r0,
      function(t) {
        return "\\" + t.charCodeAt(0).toString(16) + " ";
      }
    );
  }
  function gi(l, t, a, e, n, u, i, c) {
    l.name = "", i != null && typeof i != "function" && typeof i != "symbol" && typeof i != "boolean" ? l.type = i : l.removeAttribute("type"), t != null ? i === "number" ? (t === 0 && l.value === "" || l.value != t) && (l.value = "" + St(t)) : l.value !== "" + St(t) && (l.value = "" + St(t)) : i !== "submit" && i !== "reset" || l.removeAttribute("value"), t != null ? bi(l, i, St(t)) : a != null ? bi(l, i, St(a)) : e != null && l.removeAttribute("value"), n == null && u != null && (l.defaultChecked = !!u), n != null && (l.checked = n && typeof n != "function" && typeof n != "symbol"), c != null && typeof c != "function" && typeof c != "symbol" && typeof c != "boolean" ? l.name = "" + St(c) : l.removeAttribute("name");
  }
  function kf(l, t, a, e, n, u, i, c) {
    if (u != null && typeof u != "function" && typeof u != "symbol" && typeof u != "boolean" && (l.type = u), t != null || a != null) {
      if (!(u !== "submit" && u !== "reset" || t != null)) {
        pi(l);
        return;
      }
      a = a != null ? "" + St(a) : "", t = t != null ? "" + St(t) : a, c || t === l.value || (l.value = t), l.defaultValue = t;
    }
    e = e ?? n, e = typeof e != "function" && typeof e != "symbol" && !!e, l.checked = c ? l.checked : !!e, l.defaultChecked = !!e, i != null && typeof i != "function" && typeof i != "symbol" && typeof i != "boolean" && (l.name = i), pi(l);
  }
  function bi(l, t, a) {
    t === "number" && Fn(l.ownerDocument) === l || l.defaultValue === "" + a || (l.defaultValue = "" + a);
  }
  function ie(l, t, a, e) {
    if (l = l.options, t) {
      t = {};
      for (var n = 0; n < a.length; n++)
        t["$" + a[n]] = !0;
      for (a = 0; a < l.length; a++)
        n = t.hasOwnProperty("$" + l[a].value), l[a].selected !== n && (l[a].selected = n), n && e && (l[a].defaultSelected = !0);
    } else {
      for (a = "" + St(a), t = null, n = 0; n < l.length; n++) {
        if (l[n].value === a) {
          l[n].selected = !0, e && (l[n].defaultSelected = !0);
          return;
        }
        t !== null || l[n].disabled || (t = l[n]);
      }
      t !== null && (t.selected = !0);
    }
  }
  function Wf(l, t, a) {
    if (t != null && (t = "" + St(t), t !== l.value && (l.value = t), a == null)) {
      l.defaultValue !== t && (l.defaultValue = t);
      return;
    }
    l.defaultValue = a != null ? "" + St(a) : "";
  }
  function $f(l, t, a, e) {
    if (t == null) {
      if (e != null) {
        if (a != null) throw Error(o(92));
        if (V(e)) {
          if (1 < e.length) throw Error(o(93));
          e = e[0];
        }
        a = e;
      }
      a == null && (a = ""), t = a;
    }
    a = St(t), l.defaultValue = a, e = l.textContent, e === a && e !== "" && e !== null && (l.value = e), pi(l);
  }
  function ce(l, t) {
    if (t) {
      var a = l.firstChild;
      if (a && a === l.lastChild && a.nodeType === 3) {
        a.nodeValue = t;
        return;
      }
    }
    l.textContent = t;
  }
  var d0 = new Set(
    "animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup boxOrdinalGroup columnCount columns flex flexGrow flexPositive flexShrink flexNegative flexOrder gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight lineClamp lineHeight opacity order orphans scale tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth MozAnimationIterationCount MozBoxFlex MozBoxFlexGroup MozLineClamp msAnimationIterationCount msFlex msZoom msFlexGrow msFlexNegative msFlexOrder msFlexPositive msFlexShrink msGridColumn msGridColumnSpan msGridRow msGridRowSpan WebkitAnimationIterationCount WebkitBoxFlex WebKitBoxFlexGroup WebkitBoxOrdinalGroup WebkitColumnCount WebkitColumns WebkitFlex WebkitFlexGrow WebkitFlexPositive WebkitFlexShrink WebkitLineClamp".split(
      " "
    )
  );
  function Ff(l, t, a) {
    var e = t.indexOf("--") === 0;
    a == null || typeof a == "boolean" || a === "" ? e ? l.setProperty(t, "") : t === "float" ? l.cssFloat = "" : l[t] = "" : e ? l.setProperty(t, a) : typeof a != "number" || a === 0 || d0.has(t) ? t === "float" ? l.cssFloat = a : l[t] = ("" + a).trim() : l[t] = a + "px";
  }
  function If(l, t, a) {
    if (t != null && typeof t != "object")
      throw Error(o(62));
    if (l = l.style, a != null) {
      for (var e in a)
        !a.hasOwnProperty(e) || t != null && t.hasOwnProperty(e) || (e.indexOf("--") === 0 ? l.setProperty(e, "") : e === "float" ? l.cssFloat = "" : l[e] = "");
      for (var n in t)
        e = t[n], t.hasOwnProperty(n) && a[n] !== e && Ff(l, n, e);
    } else
      for (var u in t)
        t.hasOwnProperty(u) && Ff(l, u, t[u]);
  }
  function Si(l) {
    if (l.indexOf("-") === -1) return !1;
    switch (l) {
      case "annotation-xml":
      case "color-profile":
      case "font-face":
      case "font-face-src":
      case "font-face-uri":
      case "font-face-format":
      case "font-face-name":
      case "missing-glyph":
        return !1;
      default:
        return !0;
    }
  }
  var h0 = /* @__PURE__ */ new Map([
    ["acceptCharset", "accept-charset"],
    ["htmlFor", "for"],
    ["httpEquiv", "http-equiv"],
    ["crossOrigin", "crossorigin"],
    ["accentHeight", "accent-height"],
    ["alignmentBaseline", "alignment-baseline"],
    ["arabicForm", "arabic-form"],
    ["baselineShift", "baseline-shift"],
    ["capHeight", "cap-height"],
    ["clipPath", "clip-path"],
    ["clipRule", "clip-rule"],
    ["colorInterpolation", "color-interpolation"],
    ["colorInterpolationFilters", "color-interpolation-filters"],
    ["colorProfile", "color-profile"],
    ["colorRendering", "color-rendering"],
    ["dominantBaseline", "dominant-baseline"],
    ["enableBackground", "enable-background"],
    ["fillOpacity", "fill-opacity"],
    ["fillRule", "fill-rule"],
    ["floodColor", "flood-color"],
    ["floodOpacity", "flood-opacity"],
    ["fontFamily", "font-family"],
    ["fontSize", "font-size"],
    ["fontSizeAdjust", "font-size-adjust"],
    ["fontStretch", "font-stretch"],
    ["fontStyle", "font-style"],
    ["fontVariant", "font-variant"],
    ["fontWeight", "font-weight"],
    ["glyphName", "glyph-name"],
    ["glyphOrientationHorizontal", "glyph-orientation-horizontal"],
    ["glyphOrientationVertical", "glyph-orientation-vertical"],
    ["horizAdvX", "horiz-adv-x"],
    ["horizOriginX", "horiz-origin-x"],
    ["imageRendering", "image-rendering"],
    ["letterSpacing", "letter-spacing"],
    ["lightingColor", "lighting-color"],
    ["markerEnd", "marker-end"],
    ["markerMid", "marker-mid"],
    ["markerStart", "marker-start"],
    ["overlinePosition", "overline-position"],
    ["overlineThickness", "overline-thickness"],
    ["paintOrder", "paint-order"],
    ["panose-1", "panose-1"],
    ["pointerEvents", "pointer-events"],
    ["renderingIntent", "rendering-intent"],
    ["shapeRendering", "shape-rendering"],
    ["stopColor", "stop-color"],
    ["stopOpacity", "stop-opacity"],
    ["strikethroughPosition", "strikethrough-position"],
    ["strikethroughThickness", "strikethrough-thickness"],
    ["strokeDasharray", "stroke-dasharray"],
    ["strokeDashoffset", "stroke-dashoffset"],
    ["strokeLinecap", "stroke-linecap"],
    ["strokeLinejoin", "stroke-linejoin"],
    ["strokeMiterlimit", "stroke-miterlimit"],
    ["strokeOpacity", "stroke-opacity"],
    ["strokeWidth", "stroke-width"],
    ["textAnchor", "text-anchor"],
    ["textDecoration", "text-decoration"],
    ["textRendering", "text-rendering"],
    ["transformOrigin", "transform-origin"],
    ["underlinePosition", "underline-position"],
    ["underlineThickness", "underline-thickness"],
    ["unicodeBidi", "unicode-bidi"],
    ["unicodeRange", "unicode-range"],
    ["unitsPerEm", "units-per-em"],
    ["vAlphabetic", "v-alphabetic"],
    ["vHanging", "v-hanging"],
    ["vIdeographic", "v-ideographic"],
    ["vMathematical", "v-mathematical"],
    ["vectorEffect", "vector-effect"],
    ["vertAdvY", "vert-adv-y"],
    ["vertOriginX", "vert-origin-x"],
    ["vertOriginY", "vert-origin-y"],
    ["wordSpacing", "word-spacing"],
    ["writingMode", "writing-mode"],
    ["xmlnsXlink", "xmlns:xlink"],
    ["xHeight", "x-height"]
  ]), m0 = /^[\u0000-\u001F ]*j[\r\n\t]*a[\r\n\t]*v[\r\n\t]*a[\r\n\t]*s[\r\n\t]*c[\r\n\t]*r[\r\n\t]*i[\r\n\t]*p[\r\n\t]*t[\r\n\t]*:/i;
  function In(l) {
    return m0.test("" + l) ? "javascript:throw new Error('React has blocked a javascript: URL as a security precaution.')" : l;
  }
  function Xt() {
  }
  var Ei = null;
  function xi(l) {
    return l = l.target || l.srcElement || window, l.correspondingUseElement && (l = l.correspondingUseElement), l.nodeType === 3 ? l.parentNode : l;
  }
  var fe = null, se = null;
  function Pf(l) {
    var t = ee(l);
    if (t && (l = t.stateNode)) {
      var a = l[tt] || null;
      l: switch (l = t.stateNode, t.type) {
        case "input":
          if (gi(
            l,
            a.value,
            a.defaultValue,
            a.defaultValue,
            a.checked,
            a.defaultChecked,
            a.type,
            a.name
          ), t = a.name, a.type === "radio" && t != null) {
            for (a = l; a.parentNode; ) a = a.parentNode;
            for (a = a.querySelectorAll(
              'input[name="' + Et(
                "" + t
              ) + '"][type="radio"]'
            ), t = 0; t < a.length; t++) {
              var e = a[t];
              if (e !== l && e.form === l.form) {
                var n = e[tt] || null;
                if (!n) throw Error(o(90));
                gi(
                  e,
                  n.value,
                  n.defaultValue,
                  n.defaultValue,
                  n.checked,
                  n.defaultChecked,
                  n.type,
                  n.name
                );
              }
            }
            for (t = 0; t < a.length; t++)
              e = a[t], e.form === l.form && Jf(e);
          }
          break l;
        case "textarea":
          Wf(l, a.value, a.defaultValue);
          break l;
        case "select":
          t = a.value, t != null && ie(l, !!a.multiple, t, !1);
      }
    }
  }
  var Ai = !1;
  function ls(l, t, a) {
    if (Ai) return l(t, a);
    Ai = !0;
    try {
      var e = l(t);
      return e;
    } finally {
      if (Ai = !1, (fe !== null || se !== null) && (Lu(), fe && (t = fe, l = se, se = fe = null, Pf(t), l)))
        for (t = 0; t < l.length; t++) Pf(l[t]);
    }
  }
  function $e(l, t) {
    var a = l.stateNode;
    if (a === null) return null;
    var e = a[tt] || null;
    if (e === null) return null;
    a = e[t];
    l: switch (t) {
      case "onClick":
      case "onClickCapture":
      case "onDoubleClick":
      case "onDoubleClickCapture":
      case "onMouseDown":
      case "onMouseDownCapture":
      case "onMouseMove":
      case "onMouseMoveCapture":
      case "onMouseUp":
      case "onMouseUpCapture":
      case "onMouseEnter":
        (e = !e.disabled) || (l = l.type, e = !(l === "button" || l === "input" || l === "select" || l === "textarea")), l = !e;
        break l;
      default:
        l = !1;
    }
    if (l) return null;
    if (a && typeof a != "function")
      throw Error(
        o(231, t, typeof a)
      );
    return a;
  }
  var Qt = !(typeof window > "u" || typeof window.document > "u" || typeof window.document.createElement > "u"), Ti = !1;
  if (Qt)
    try {
      var Fe = {};
      Object.defineProperty(Fe, "passive", {
        get: function() {
          Ti = !0;
        }
      }), window.addEventListener("test", Fe, Fe), window.removeEventListener("test", Fe, Fe);
    } catch {
      Ti = !1;
    }
  var fa = null, zi = null, Pn = null;
  function ts() {
    if (Pn) return Pn;
    var l, t = zi, a = t.length, e, n = "value" in fa ? fa.value : fa.textContent, u = n.length;
    for (l = 0; l < a && t[l] === n[l]; l++) ;
    var i = a - l;
    for (e = 1; e <= i && t[a - e] === n[u - e]; e++) ;
    return Pn = n.slice(l, 1 < e ? 1 - e : void 0);
  }
  function lu(l) {
    var t = l.keyCode;
    return "charCode" in l ? (l = l.charCode, l === 0 && t === 13 && (l = 13)) : l = t, l === 10 && (l = 13), 32 <= l || l === 13 ? l : 0;
  }
  function tu() {
    return !0;
  }
  function as() {
    return !1;
  }
  function at(l) {
    function t(a, e, n, u, i) {
      this._reactName = a, this._targetInst = n, this.type = e, this.nativeEvent = u, this.target = i, this.currentTarget = null;
      for (var c in l)
        l.hasOwnProperty(c) && (a = l[c], this[c] = a ? a(u) : u[c]);
      return this.isDefaultPrevented = (u.defaultPrevented != null ? u.defaultPrevented : u.returnValue === !1) ? tu : as, this.isPropagationStopped = as, this;
    }
    return j(t.prototype, {
      preventDefault: function() {
        this.defaultPrevented = !0;
        var a = this.nativeEvent;
        a && (a.preventDefault ? a.preventDefault() : typeof a.returnValue != "unknown" && (a.returnValue = !1), this.isDefaultPrevented = tu);
      },
      stopPropagation: function() {
        var a = this.nativeEvent;
        a && (a.stopPropagation ? a.stopPropagation() : typeof a.cancelBubble != "unknown" && (a.cancelBubble = !0), this.isPropagationStopped = tu);
      },
      persist: function() {
      },
      isPersistent: tu
    }), t;
  }
  var ja = {
    eventPhase: 0,
    bubbles: 0,
    cancelable: 0,
    timeStamp: function(l) {
      return l.timeStamp || Date.now();
    },
    defaultPrevented: 0,
    isTrusted: 0
  }, au = at(ja), Ie = j({}, ja, { view: 0, detail: 0 }), v0 = at(Ie), Ni, _i, Pe, eu = j({}, Ie, {
    screenX: 0,
    screenY: 0,
    clientX: 0,
    clientY: 0,
    pageX: 0,
    pageY: 0,
    ctrlKey: 0,
    shiftKey: 0,
    altKey: 0,
    metaKey: 0,
    getModifierState: Ui,
    button: 0,
    buttons: 0,
    relatedTarget: function(l) {
      return l.relatedTarget === void 0 ? l.fromElement === l.srcElement ? l.toElement : l.fromElement : l.relatedTarget;
    },
    movementX: function(l) {
      return "movementX" in l ? l.movementX : (l !== Pe && (Pe && l.type === "mousemove" ? (Ni = l.screenX - Pe.screenX, _i = l.screenY - Pe.screenY) : _i = Ni = 0, Pe = l), Ni);
    },
    movementY: function(l) {
      return "movementY" in l ? l.movementY : _i;
    }
  }), es = at(eu), y0 = j({}, eu, { dataTransfer: 0 }), p0 = at(y0), g0 = j({}, Ie, { relatedTarget: 0 }), Oi = at(g0), b0 = j({}, ja, {
    animationName: 0,
    elapsedTime: 0,
    pseudoElement: 0
  }), S0 = at(b0), E0 = j({}, ja, {
    clipboardData: function(l) {
      return "clipboardData" in l ? l.clipboardData : window.clipboardData;
    }
  }), x0 = at(E0), A0 = j({}, ja, { data: 0 }), ns = at(A0), T0 = {
    Esc: "Escape",
    Spacebar: " ",
    Left: "ArrowLeft",
    Up: "ArrowUp",
    Right: "ArrowRight",
    Down: "ArrowDown",
    Del: "Delete",
    Win: "OS",
    Menu: "ContextMenu",
    Apps: "ContextMenu",
    Scroll: "ScrollLock",
    MozPrintableKey: "Unidentified"
  }, z0 = {
    8: "Backspace",
    9: "Tab",
    12: "Clear",
    13: "Enter",
    16: "Shift",
    17: "Control",
    18: "Alt",
    19: "Pause",
    20: "CapsLock",
    27: "Escape",
    32: " ",
    33: "PageUp",
    34: "PageDown",
    35: "End",
    36: "Home",
    37: "ArrowLeft",
    38: "ArrowUp",
    39: "ArrowRight",
    40: "ArrowDown",
    45: "Insert",
    46: "Delete",
    112: "F1",
    113: "F2",
    114: "F3",
    115: "F4",
    116: "F5",
    117: "F6",
    118: "F7",
    119: "F8",
    120: "F9",
    121: "F10",
    122: "F11",
    123: "F12",
    144: "NumLock",
    145: "ScrollLock",
    224: "Meta"
  }, N0 = {
    Alt: "altKey",
    Control: "ctrlKey",
    Meta: "metaKey",
    Shift: "shiftKey"
  };
  function _0(l) {
    var t = this.nativeEvent;
    return t.getModifierState ? t.getModifierState(l) : (l = N0[l]) ? !!t[l] : !1;
  }
  function Ui() {
    return _0;
  }
  var O0 = j({}, Ie, {
    key: function(l) {
      if (l.key) {
        var t = T0[l.key] || l.key;
        if (t !== "Unidentified") return t;
      }
      return l.type === "keypress" ? (l = lu(l), l === 13 ? "Enter" : String.fromCharCode(l)) : l.type === "keydown" || l.type === "keyup" ? z0[l.keyCode] || "Unidentified" : "";
    },
    code: 0,
    location: 0,
    ctrlKey: 0,
    shiftKey: 0,
    altKey: 0,
    metaKey: 0,
    repeat: 0,
    locale: 0,
    getModifierState: Ui,
    charCode: function(l) {
      return l.type === "keypress" ? lu(l) : 0;
    },
    keyCode: function(l) {
      return l.type === "keydown" || l.type === "keyup" ? l.keyCode : 0;
    },
    which: function(l) {
      return l.type === "keypress" ? lu(l) : l.type === "keydown" || l.type === "keyup" ? l.keyCode : 0;
    }
  }), U0 = at(O0), D0 = j({}, eu, {
    pointerId: 0,
    width: 0,
    height: 0,
    pressure: 0,
    tangentialPressure: 0,
    tiltX: 0,
    tiltY: 0,
    twist: 0,
    pointerType: 0,
    isPrimary: 0
  }), us = at(D0), M0 = j({}, Ie, {
    touches: 0,
    targetTouches: 0,
    changedTouches: 0,
    altKey: 0,
    metaKey: 0,
    ctrlKey: 0,
    shiftKey: 0,
    getModifierState: Ui
  }), R0 = at(M0), C0 = j({}, ja, {
    propertyName: 0,
    elapsedTime: 0,
    pseudoElement: 0
  }), j0 = at(C0), H0 = j({}, eu, {
    deltaX: function(l) {
      return "deltaX" in l ? l.deltaX : "wheelDeltaX" in l ? -l.wheelDeltaX : 0;
    },
    deltaY: function(l) {
      return "deltaY" in l ? l.deltaY : "wheelDeltaY" in l ? -l.wheelDeltaY : "wheelDelta" in l ? -l.wheelDelta : 0;
    },
    deltaZ: 0,
    deltaMode: 0
  }), B0 = at(H0), q0 = j({}, ja, {
    newState: 0,
    oldState: 0
  }), Y0 = at(q0), L0 = [9, 13, 27, 32], Di = Qt && "CompositionEvent" in window, ln = null;
  Qt && "documentMode" in document && (ln = document.documentMode);
  var G0 = Qt && "TextEvent" in window && !ln, is = Qt && (!Di || ln && 8 < ln && 11 >= ln), cs = " ", fs = !1;
  function ss(l, t) {
    switch (l) {
      case "keyup":
        return L0.indexOf(t.keyCode) !== -1;
      case "keydown":
        return t.keyCode !== 229;
      case "keypress":
      case "mousedown":
      case "focusout":
        return !0;
      default:
        return !1;
    }
  }
  function os(l) {
    return l = l.detail, typeof l == "object" && "data" in l ? l.data : null;
  }
  var oe = !1;
  function X0(l, t) {
    switch (l) {
      case "compositionend":
        return os(t);
      case "keypress":
        return t.which !== 32 ? null : (fs = !0, cs);
      case "textInput":
        return l = t.data, l === cs && fs ? null : l;
      default:
        return null;
    }
  }
  function Q0(l, t) {
    if (oe)
      return l === "compositionend" || !Di && ss(l, t) ? (l = ts(), Pn = zi = fa = null, oe = !1, l) : null;
    switch (l) {
      case "paste":
        return null;
      case "keypress":
        if (!(t.ctrlKey || t.altKey || t.metaKey) || t.ctrlKey && t.altKey) {
          if (t.char && 1 < t.char.length)
            return t.char;
          if (t.which) return String.fromCharCode(t.which);
        }
        return null;
      case "compositionend":
        return is && t.locale !== "ko" ? null : t.data;
      default:
        return null;
    }
  }
  var Z0 = {
    color: !0,
    date: !0,
    datetime: !0,
    "datetime-local": !0,
    email: !0,
    month: !0,
    number: !0,
    password: !0,
    range: !0,
    search: !0,
    tel: !0,
    text: !0,
    time: !0,
    url: !0,
    week: !0
  };
  function rs(l) {
    var t = l && l.nodeName && l.nodeName.toLowerCase();
    return t === "input" ? !!Z0[l.type] : t === "textarea";
  }
  function ds(l, t, a, e) {
    fe ? se ? se.push(e) : se = [e] : fe = e, t = wu(t, "onChange"), 0 < t.length && (a = new au(
      "onChange",
      "change",
      null,
      a,
      e
    ), l.push({ event: a, listeners: t }));
  }
  var tn = null, an = null;
  function V0(l) {
    Wr(l, 0);
  }
  function nu(l) {
    var t = We(l);
    if (Jf(t)) return l;
  }
  function hs(l, t) {
    if (l === "change") return t;
  }
  var ms = !1;
  if (Qt) {
    var Mi;
    if (Qt) {
      var Ri = "oninput" in document;
      if (!Ri) {
        var vs = document.createElement("div");
        vs.setAttribute("oninput", "return;"), Ri = typeof vs.oninput == "function";
      }
      Mi = Ri;
    } else Mi = !1;
    ms = Mi && (!document.documentMode || 9 < document.documentMode);
  }
  function ys() {
    tn && (tn.detachEvent("onpropertychange", ps), an = tn = null);
  }
  function ps(l) {
    if (l.propertyName === "value" && nu(an)) {
      var t = [];
      ds(
        t,
        an,
        l,
        xi(l)
      ), ls(V0, t);
    }
  }
  function K0(l, t, a) {
    l === "focusin" ? (ys(), tn = t, an = a, tn.attachEvent("onpropertychange", ps)) : l === "focusout" && ys();
  }
  function w0(l) {
    if (l === "selectionchange" || l === "keyup" || l === "keydown")
      return nu(an);
  }
  function J0(l, t) {
    if (l === "click") return nu(t);
  }
  function k0(l, t) {
    if (l === "input" || l === "change")
      return nu(t);
  }
  function W0(l, t) {
    return l === t && (l !== 0 || 1 / l === 1 / t) || l !== l && t !== t;
  }
  var dt = typeof Object.is == "function" ? Object.is : W0;
  function en(l, t) {
    if (dt(l, t)) return !0;
    if (typeof l != "object" || l === null || typeof t != "object" || t === null)
      return !1;
    var a = Object.keys(l), e = Object.keys(t);
    if (a.length !== e.length) return !1;
    for (e = 0; e < a.length; e++) {
      var n = a[e];
      if (!Xe.call(t, n) || !dt(l[n], t[n]))
        return !1;
    }
    return !0;
  }
  function gs(l) {
    for (; l && l.firstChild; ) l = l.firstChild;
    return l;
  }
  function bs(l, t) {
    var a = gs(l);
    l = 0;
    for (var e; a; ) {
      if (a.nodeType === 3) {
        if (e = l + a.textContent.length, l <= t && e >= t)
          return { node: a, offset: t - l };
        l = e;
      }
      l: {
        for (; a; ) {
          if (a.nextSibling) {
            a = a.nextSibling;
            break l;
          }
          a = a.parentNode;
        }
        a = void 0;
      }
      a = gs(a);
    }
  }
  function Ss(l, t) {
    return l && t ? l === t ? !0 : l && l.nodeType === 3 ? !1 : t && t.nodeType === 3 ? Ss(l, t.parentNode) : "contains" in l ? l.contains(t) : l.compareDocumentPosition ? !!(l.compareDocumentPosition(t) & 16) : !1 : !1;
  }
  function Es(l) {
    l = l != null && l.ownerDocument != null && l.ownerDocument.defaultView != null ? l.ownerDocument.defaultView : window;
    for (var t = Fn(l.document); t instanceof l.HTMLIFrameElement; ) {
      try {
        var a = typeof t.contentWindow.location.href == "string";
      } catch {
        a = !1;
      }
      if (a) l = t.contentWindow;
      else break;
      t = Fn(l.document);
    }
    return t;
  }
  function Ci(l) {
    var t = l && l.nodeName && l.nodeName.toLowerCase();
    return t && (t === "input" && (l.type === "text" || l.type === "search" || l.type === "tel" || l.type === "url" || l.type === "password") || t === "textarea" || l.contentEditable === "true");
  }
  var $0 = Qt && "documentMode" in document && 11 >= document.documentMode, re = null, ji = null, nn = null, Hi = !1;
  function xs(l, t, a) {
    var e = a.window === a ? a.document : a.nodeType === 9 ? a : a.ownerDocument;
    Hi || re == null || re !== Fn(e) || (e = re, "selectionStart" in e && Ci(e) ? e = { start: e.selectionStart, end: e.selectionEnd } : (e = (e.ownerDocument && e.ownerDocument.defaultView || window).getSelection(), e = {
      anchorNode: e.anchorNode,
      anchorOffset: e.anchorOffset,
      focusNode: e.focusNode,
      focusOffset: e.focusOffset
    }), nn && en(nn, e) || (nn = e, e = wu(ji, "onSelect"), 0 < e.length && (t = new au(
      "onSelect",
      "select",
      null,
      t,
      a
    ), l.push({ event: t, listeners: e }), t.target = re)));
  }
  function Ha(l, t) {
    var a = {};
    return a[l.toLowerCase()] = t.toLowerCase(), a["Webkit" + l] = "webkit" + t, a["Moz" + l] = "moz" + t, a;
  }
  var de = {
    animationend: Ha("Animation", "AnimationEnd"),
    animationiteration: Ha("Animation", "AnimationIteration"),
    animationstart: Ha("Animation", "AnimationStart"),
    transitionrun: Ha("Transition", "TransitionRun"),
    transitionstart: Ha("Transition", "TransitionStart"),
    transitioncancel: Ha("Transition", "TransitionCancel"),
    transitionend: Ha("Transition", "TransitionEnd")
  }, Bi = {}, As = {};
  Qt && (As = document.createElement("div").style, "AnimationEvent" in window || (delete de.animationend.animation, delete de.animationiteration.animation, delete de.animationstart.animation), "TransitionEvent" in window || delete de.transitionend.transition);
  function Ba(l) {
    if (Bi[l]) return Bi[l];
    if (!de[l]) return l;
    var t = de[l], a;
    for (a in t)
      if (t.hasOwnProperty(a) && a in As)
        return Bi[l] = t[a];
    return l;
  }
  var Ts = Ba("animationend"), zs = Ba("animationiteration"), Ns = Ba("animationstart"), F0 = Ba("transitionrun"), I0 = Ba("transitionstart"), P0 = Ba("transitioncancel"), _s = Ba("transitionend"), Os = /* @__PURE__ */ new Map(), qi = "abort auxClick beforeToggle cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(
    " "
  );
  qi.push("scrollEnd");
  function Rt(l, t) {
    Os.set(l, t), Ca(t, [l]);
  }
  var uu = typeof reportError == "function" ? reportError : function(l) {
    if (typeof window == "object" && typeof window.ErrorEvent == "function") {
      var t = new window.ErrorEvent("error", {
        bubbles: !0,
        cancelable: !0,
        message: typeof l == "object" && l !== null && typeof l.message == "string" ? String(l.message) : String(l),
        error: l
      });
      if (!window.dispatchEvent(t)) return;
    } else if (typeof process == "object" && typeof process.emit == "function") {
      process.emit("uncaughtException", l);
      return;
    }
    console.error(l);
  }, xt = [], he = 0, Yi = 0;
  function iu() {
    for (var l = he, t = Yi = he = 0; t < l; ) {
      var a = xt[t];
      xt[t++] = null;
      var e = xt[t];
      xt[t++] = null;
      var n = xt[t];
      xt[t++] = null;
      var u = xt[t];
      if (xt[t++] = null, e !== null && n !== null) {
        var i = e.pending;
        i === null ? n.next = n : (n.next = i.next, i.next = n), e.pending = n;
      }
      u !== 0 && Us(a, n, u);
    }
  }
  function cu(l, t, a, e) {
    xt[he++] = l, xt[he++] = t, xt[he++] = a, xt[he++] = e, Yi |= e, l.lanes |= e, l = l.alternate, l !== null && (l.lanes |= e);
  }
  function Li(l, t, a, e) {
    return cu(l, t, a, e), fu(l);
  }
  function qa(l, t) {
    return cu(l, null, null, t), fu(l);
  }
  function Us(l, t, a) {
    l.lanes |= a;
    var e = l.alternate;
    e !== null && (e.lanes |= a);
    for (var n = !1, u = l.return; u !== null; )
      u.childLanes |= a, e = u.alternate, e !== null && (e.childLanes |= a), u.tag === 22 && (l = u.stateNode, l === null || l._visibility & 1 || (n = !0)), l = u, u = u.return;
    return l.tag === 3 ? (u = l.stateNode, n && t !== null && (n = 31 - rt(a), l = u.hiddenUpdates, e = l[n], e === null ? l[n] = [t] : e.push(t), t.lane = a | 536870912), u) : null;
  }
  function fu(l) {
    if (50 < _n)
      throw _n = 0, kc = null, Error(o(185));
    for (var t = l.return; t !== null; )
      l = t, t = l.return;
    return l.tag === 3 ? l.stateNode : null;
  }
  var me = {};
  function lh(l, t, a, e) {
    this.tag = l, this.key = a, this.sibling = this.child = this.return = this.stateNode = this.type = this.elementType = null, this.index = 0, this.refCleanup = this.ref = null, this.pendingProps = t, this.dependencies = this.memoizedState = this.updateQueue = this.memoizedProps = null, this.mode = e, this.subtreeFlags = this.flags = 0, this.deletions = null, this.childLanes = this.lanes = 0, this.alternate = null;
  }
  function ht(l, t, a, e) {
    return new lh(l, t, a, e);
  }
  function Gi(l) {
    return l = l.prototype, !(!l || !l.isReactComponent);
  }
  function Zt(l, t) {
    var a = l.alternate;
    return a === null ? (a = ht(
      l.tag,
      t,
      l.key,
      l.mode
    ), a.elementType = l.elementType, a.type = l.type, a.stateNode = l.stateNode, a.alternate = l, l.alternate = a) : (a.pendingProps = t, a.type = l.type, a.flags = 0, a.subtreeFlags = 0, a.deletions = null), a.flags = l.flags & 65011712, a.childLanes = l.childLanes, a.lanes = l.lanes, a.child = l.child, a.memoizedProps = l.memoizedProps, a.memoizedState = l.memoizedState, a.updateQueue = l.updateQueue, t = l.dependencies, a.dependencies = t === null ? null : { lanes: t.lanes, firstContext: t.firstContext }, a.sibling = l.sibling, a.index = l.index, a.ref = l.ref, a.refCleanup = l.refCleanup, a;
  }
  function Ds(l, t) {
    l.flags &= 65011714;
    var a = l.alternate;
    return a === null ? (l.childLanes = 0, l.lanes = t, l.child = null, l.subtreeFlags = 0, l.memoizedProps = null, l.memoizedState = null, l.updateQueue = null, l.dependencies = null, l.stateNode = null) : (l.childLanes = a.childLanes, l.lanes = a.lanes, l.child = a.child, l.subtreeFlags = 0, l.deletions = null, l.memoizedProps = a.memoizedProps, l.memoizedState = a.memoizedState, l.updateQueue = a.updateQueue, l.type = a.type, t = a.dependencies, l.dependencies = t === null ? null : {
      lanes: t.lanes,
      firstContext: t.firstContext
    }), l;
  }
  function su(l, t, a, e, n, u) {
    var i = 0;
    if (e = l, typeof l == "function") Gi(l) && (i = 1);
    else if (typeof l == "string")
      i = um(
        l,
        a,
        D.current
      ) ? 26 : l === "html" || l === "head" || l === "body" ? 27 : 5;
    else
      l: switch (l) {
        case lt:
          return l = ht(31, a, t, n), l.elementType = lt, l.lanes = u, l;
        case ul:
          return Ya(a.children, n, u, t);
        case ft:
          i = 8, n |= 24;
          break;
        case Dl:
          return l = ht(12, a, t, n | 2), l.elementType = Dl, l.lanes = u, l;
        case Tl:
          return l = ht(13, a, t, n), l.elementType = Tl, l.lanes = u, l;
        case ll:
          return l = ht(19, a, t, n), l.elementType = ll, l.lanes = u, l;
        default:
          if (typeof l == "object" && l !== null)
            switch (l.$$typeof) {
              case gl:
                i = 10;
                break l;
              case Dt:
                i = 9;
                break l;
              case Ql:
                i = 11;
                break l;
              case L:
                i = 14;
                break l;
              case _l:
                i = 16, e = null;
                break l;
            }
          i = 29, a = Error(
            o(130, l === null ? "null" : typeof l, "")
          ), e = null;
      }
    return t = ht(i, a, t, n), t.elementType = l, t.type = e, t.lanes = u, t;
  }
  function Ya(l, t, a, e) {
    return l = ht(7, l, e, t), l.lanes = a, l;
  }
  function Xi(l, t, a) {
    return l = ht(6, l, null, t), l.lanes = a, l;
  }
  function Ms(l) {
    var t = ht(18, null, null, 0);
    return t.stateNode = l, t;
  }
  function Qi(l, t, a) {
    return t = ht(
      4,
      l.children !== null ? l.children : [],
      l.key,
      t
    ), t.lanes = a, t.stateNode = {
      containerInfo: l.containerInfo,
      pendingChildren: null,
      implementation: l.implementation
    }, t;
  }
  var Rs = /* @__PURE__ */ new WeakMap();
  function At(l, t) {
    if (typeof l == "object" && l !== null) {
      var a = Rs.get(l);
      return a !== void 0 ? a : (t = {
        value: l,
        source: t,
        stack: Qn(t)
      }, Rs.set(l, t), t);
    }
    return {
      value: l,
      source: t,
      stack: Qn(t)
    };
  }
  var ve = [], ye = 0, ou = null, un = 0, Tt = [], zt = 0, sa = null, Ht = 1, Bt = "";
  function Vt(l, t) {
    ve[ye++] = un, ve[ye++] = ou, ou = l, un = t;
  }
  function Cs(l, t, a) {
    Tt[zt++] = Ht, Tt[zt++] = Bt, Tt[zt++] = sa, sa = l;
    var e = Ht;
    l = Bt;
    var n = 32 - rt(e) - 1;
    e &= ~(1 << n), a += 1;
    var u = 32 - rt(t) + n;
    if (30 < u) {
      var i = n - n % 5;
      u = (e & (1 << i) - 1).toString(32), e >>= i, n -= i, Ht = 1 << 32 - rt(t) + n | a << n | e, Bt = u + l;
    } else
      Ht = 1 << u | a << n | e, Bt = l;
  }
  function Zi(l) {
    l.return !== null && (Vt(l, 1), Cs(l, 1, 0));
  }
  function Vi(l) {
    for (; l === ou; )
      ou = ve[--ye], ve[ye] = null, un = ve[--ye], ve[ye] = null;
    for (; l === sa; )
      sa = Tt[--zt], Tt[zt] = null, Bt = Tt[--zt], Tt[zt] = null, Ht = Tt[--zt], Tt[zt] = null;
  }
  function js(l, t) {
    Tt[zt++] = Ht, Tt[zt++] = Bt, Tt[zt++] = sa, Ht = t.id, Bt = t.overflow, sa = l;
  }
  var Kl = null, Sl = null, P = !1, oa = null, Nt = !1, Ki = Error(o(519));
  function ra(l) {
    var t = Error(
      o(
        418,
        1 < arguments.length && arguments[1] !== void 0 && arguments[1] ? "text" : "HTML",
        ""
      )
    );
    throw cn(At(t, l)), Ki;
  }
  function Hs(l) {
    var t = l.stateNode, a = l.type, e = l.memoizedProps;
    switch (t[Vl] = l, t[tt] = e, a) {
      case "dialog":
        $("cancel", t), $("close", t);
        break;
      case "iframe":
      case "object":
      case "embed":
        $("load", t);
        break;
      case "video":
      case "audio":
        for (a = 0; a < Un.length; a++)
          $(Un[a], t);
        break;
      case "source":
        $("error", t);
        break;
      case "img":
      case "image":
      case "link":
        $("error", t), $("load", t);
        break;
      case "details":
        $("toggle", t);
        break;
      case "input":
        $("invalid", t), kf(
          t,
          e.value,
          e.defaultValue,
          e.checked,
          e.defaultChecked,
          e.type,
          e.name,
          !0
        );
        break;
      case "select":
        $("invalid", t);
        break;
      case "textarea":
        $("invalid", t), $f(t, e.value, e.defaultValue, e.children);
    }
    a = e.children, typeof a != "string" && typeof a != "number" && typeof a != "bigint" || t.textContent === "" + a || e.suppressHydrationWarning === !0 || Pr(t.textContent, a) ? (e.popover != null && ($("beforetoggle", t), $("toggle", t)), e.onScroll != null && $("scroll", t), e.onScrollEnd != null && $("scrollend", t), e.onClick != null && (t.onclick = Xt), t = !0) : t = !1, t || ra(l, !0);
  }
  function Bs(l) {
    for (Kl = l.return; Kl; )
      switch (Kl.tag) {
        case 5:
        case 31:
        case 13:
          Nt = !1;
          return;
        case 27:
        case 3:
          Nt = !0;
          return;
        default:
          Kl = Kl.return;
      }
  }
  function pe(l) {
    if (l !== Kl) return !1;
    if (!P) return Bs(l), P = !0, !1;
    var t = l.tag, a;
    if ((a = t !== 3 && t !== 27) && ((a = t === 5) && (a = l.type, a = !(a !== "form" && a !== "button") || of(l.type, l.memoizedProps)), a = !a), a && Sl && ra(l), Bs(l), t === 13) {
      if (l = l.memoizedState, l = l !== null ? l.dehydrated : null, !l) throw Error(o(317));
      Sl = fd(l);
    } else if (t === 31) {
      if (l = l.memoizedState, l = l !== null ? l.dehydrated : null, !l) throw Error(o(317));
      Sl = fd(l);
    } else
      t === 27 ? (t = Sl, za(l.type) ? (l = vf, vf = null, Sl = l) : Sl = t) : Sl = Kl ? Ot(l.stateNode.nextSibling) : null;
    return !0;
  }
  function La() {
    Sl = Kl = null, P = !1;
  }
  function wi() {
    var l = oa;
    return l !== null && (it === null ? it = l : it.push.apply(
      it,
      l
    ), oa = null), l;
  }
  function cn(l) {
    oa === null ? oa = [l] : oa.push(l);
  }
  var Ji = d(null), Ga = null, Kt = null;
  function da(l, t, a) {
    O(Ji, t._currentValue), t._currentValue = a;
  }
  function wt(l) {
    l._currentValue = Ji.current, z(Ji);
  }
  function ki(l, t, a) {
    for (; l !== null; ) {
      var e = l.alternate;
      if ((l.childLanes & t) !== t ? (l.childLanes |= t, e !== null && (e.childLanes |= t)) : e !== null && (e.childLanes & t) !== t && (e.childLanes |= t), l === a) break;
      l = l.return;
    }
  }
  function Wi(l, t, a, e) {
    var n = l.child;
    for (n !== null && (n.return = l); n !== null; ) {
      var u = n.dependencies;
      if (u !== null) {
        var i = n.child;
        u = u.firstContext;
        l: for (; u !== null; ) {
          var c = u;
          u = n;
          for (var s = 0; s < t.length; s++)
            if (c.context === t[s]) {
              u.lanes |= a, c = u.alternate, c !== null && (c.lanes |= a), ki(
                u.return,
                a,
                l
              ), e || (i = null);
              break l;
            }
          u = c.next;
        }
      } else if (n.tag === 18) {
        if (i = n.return, i === null) throw Error(o(341));
        i.lanes |= a, u = i.alternate, u !== null && (u.lanes |= a), ki(i, a, l), i = null;
      } else i = n.child;
      if (i !== null) i.return = n;
      else
        for (i = n; i !== null; ) {
          if (i === l) {
            i = null;
            break;
          }
          if (n = i.sibling, n !== null) {
            n.return = i.return, i = n;
            break;
          }
          i = i.return;
        }
      n = i;
    }
  }
  function ge(l, t, a, e) {
    l = null;
    for (var n = t, u = !1; n !== null; ) {
      if (!u) {
        if ((n.flags & 524288) !== 0) u = !0;
        else if ((n.flags & 262144) !== 0) break;
      }
      if (n.tag === 10) {
        var i = n.alternate;
        if (i === null) throw Error(o(387));
        if (i = i.memoizedProps, i !== null) {
          var c = n.type;
          dt(n.pendingProps.value, i.value) || (l !== null ? l.push(c) : l = [c]);
        }
      } else if (n === tl.current) {
        if (i = n.alternate, i === null) throw Error(o(387));
        i.memoizedState.memoizedState !== n.memoizedState.memoizedState && (l !== null ? l.push(jn) : l = [jn]);
      }
      n = n.return;
    }
    l !== null && Wi(
      t,
      l,
      a,
      e
    ), t.flags |= 262144;
  }
  function ru(l) {
    for (l = l.firstContext; l !== null; ) {
      if (!dt(
        l.context._currentValue,
        l.memoizedValue
      ))
        return !0;
      l = l.next;
    }
    return !1;
  }
  function Xa(l) {
    Ga = l, Kt = null, l = l.dependencies, l !== null && (l.firstContext = null);
  }
  function wl(l) {
    return qs(Ga, l);
  }
  function du(l, t) {
    return Ga === null && Xa(l), qs(l, t);
  }
  function qs(l, t) {
    var a = t._currentValue;
    if (t = { context: t, memoizedValue: a, next: null }, Kt === null) {
      if (l === null) throw Error(o(308));
      Kt = t, l.dependencies = { lanes: 0, firstContext: t }, l.flags |= 524288;
    } else Kt = Kt.next = t;
    return a;
  }
  var th = typeof AbortController < "u" ? AbortController : function() {
    var l = [], t = this.signal = {
      aborted: !1,
      addEventListener: function(a, e) {
        l.push(e);
      }
    };
    this.abort = function() {
      t.aborted = !0, l.forEach(function(a) {
        return a();
      });
    };
  }, ah = f.unstable_scheduleCallback, eh = f.unstable_NormalPriority, Cl = {
    $$typeof: gl,
    Consumer: null,
    Provider: null,
    _currentValue: null,
    _currentValue2: null,
    _threadCount: 0
  };
  function $i() {
    return {
      controller: new th(),
      data: /* @__PURE__ */ new Map(),
      refCount: 0
    };
  }
  function fn(l) {
    l.refCount--, l.refCount === 0 && ah(eh, function() {
      l.controller.abort();
    });
  }
  var sn = null, Fi = 0, be = 0, Se = null;
  function nh(l, t) {
    if (sn === null) {
      var a = sn = [];
      Fi = 0, be = lf(), Se = {
        status: "pending",
        value: void 0,
        then: function(e) {
          a.push(e);
        }
      };
    }
    return Fi++, t.then(Ys, Ys), t;
  }
  function Ys() {
    if (--Fi === 0 && sn !== null) {
      Se !== null && (Se.status = "fulfilled");
      var l = sn;
      sn = null, be = 0, Se = null;
      for (var t = 0; t < l.length; t++) (0, l[t])();
    }
  }
  function uh(l, t) {
    var a = [], e = {
      status: "pending",
      value: null,
      reason: null,
      then: function(n) {
        a.push(n);
      }
    };
    return l.then(
      function() {
        e.status = "fulfilled", e.value = t;
        for (var n = 0; n < a.length; n++) (0, a[n])(t);
      },
      function(n) {
        for (e.status = "rejected", e.reason = n, n = 0; n < a.length; n++)
          (0, a[n])(void 0);
      }
    ), e;
  }
  var Ls = E.S;
  E.S = function(l, t) {
    Ar = Zl(), typeof t == "object" && t !== null && typeof t.then == "function" && nh(l, t), Ls !== null && Ls(l, t);
  };
  var Qa = d(null);
  function Ii() {
    var l = Qa.current;
    return l !== null ? l : bl.pooledCache;
  }
  function hu(l, t) {
    t === null ? O(Qa, Qa.current) : O(Qa, t.pool);
  }
  function Gs() {
    var l = Ii();
    return l === null ? null : { parent: Cl._currentValue, pool: l };
  }
  var Ee = Error(o(460)), Pi = Error(o(474)), mu = Error(o(542)), vu = { then: function() {
  } };
  function Xs(l) {
    return l = l.status, l === "fulfilled" || l === "rejected";
  }
  function Qs(l, t, a) {
    switch (a = l[a], a === void 0 ? l.push(t) : a !== t && (t.then(Xt, Xt), t = a), t.status) {
      case "fulfilled":
        return t.value;
      case "rejected":
        throw l = t.reason, Vs(l), l;
      default:
        if (typeof t.status == "string") t.then(Xt, Xt);
        else {
          if (l = bl, l !== null && 100 < l.shellSuspendCounter)
            throw Error(o(482));
          l = t, l.status = "pending", l.then(
            function(e) {
              if (t.status === "pending") {
                var n = t;
                n.status = "fulfilled", n.value = e;
              }
            },
            function(e) {
              if (t.status === "pending") {
                var n = t;
                n.status = "rejected", n.reason = e;
              }
            }
          );
        }
        switch (t.status) {
          case "fulfilled":
            return t.value;
          case "rejected":
            throw l = t.reason, Vs(l), l;
        }
        throw Va = t, Ee;
    }
  }
  function Za(l) {
    try {
      var t = l._init;
      return t(l._payload);
    } catch (a) {
      throw a !== null && typeof a == "object" && typeof a.then == "function" ? (Va = a, Ee) : a;
    }
  }
  var Va = null;
  function Zs() {
    if (Va === null) throw Error(o(459));
    var l = Va;
    return Va = null, l;
  }
  function Vs(l) {
    if (l === Ee || l === mu)
      throw Error(o(483));
  }
  var xe = null, on = 0;
  function yu(l) {
    var t = on;
    return on += 1, xe === null && (xe = []), Qs(xe, l, t);
  }
  function rn(l, t) {
    t = t.props.ref, l.ref = t !== void 0 ? t : null;
  }
  function pu(l, t) {
    throw t.$$typeof === hl ? Error(o(525)) : (l = Object.prototype.toString.call(t), Error(
      o(
        31,
        l === "[object Object]" ? "object with keys {" + Object.keys(t).join(", ") + "}" : l
      )
    ));
  }
  function Ks(l) {
    function t(m, r) {
      if (l) {
        var v = m.deletions;
        v === null ? (m.deletions = [r], m.flags |= 16) : v.push(r);
      }
    }
    function a(m, r) {
      if (!l) return null;
      for (; r !== null; )
        t(m, r), r = r.sibling;
      return null;
    }
    function e(m) {
      for (var r = /* @__PURE__ */ new Map(); m !== null; )
        m.key !== null ? r.set(m.key, m) : r.set(m.index, m), m = m.sibling;
      return r;
    }
    function n(m, r) {
      return m = Zt(m, r), m.index = 0, m.sibling = null, m;
    }
    function u(m, r, v) {
      return m.index = v, l ? (v = m.alternate, v !== null ? (v = v.index, v < r ? (m.flags |= 67108866, r) : v) : (m.flags |= 67108866, r)) : (m.flags |= 1048576, r);
    }
    function i(m) {
      return l && m.alternate === null && (m.flags |= 67108866), m;
    }
    function c(m, r, v, A) {
      return r === null || r.tag !== 6 ? (r = Xi(v, m.mode, A), r.return = m, r) : (r = n(r, v), r.return = m, r);
    }
    function s(m, r, v, A) {
      var H = v.type;
      return H === ul ? x(
        m,
        r,
        v.props.children,
        A,
        v.key
      ) : r !== null && (r.elementType === H || typeof H == "object" && H !== null && H.$$typeof === _l && Za(H) === r.type) ? (r = n(r, v.props), rn(r, v), r.return = m, r) : (r = su(
        v.type,
        v.key,
        v.props,
        null,
        m.mode,
        A
      ), rn(r, v), r.return = m, r);
    }
    function y(m, r, v, A) {
      return r === null || r.tag !== 4 || r.stateNode.containerInfo !== v.containerInfo || r.stateNode.implementation !== v.implementation ? (r = Qi(v, m.mode, A), r.return = m, r) : (r = n(r, v.children || []), r.return = m, r);
    }
    function x(m, r, v, A, H) {
      return r === null || r.tag !== 7 ? (r = Ya(
        v,
        m.mode,
        A,
        H
      ), r.return = m, r) : (r = n(r, v), r.return = m, r);
    }
    function N(m, r, v) {
      if (typeof r == "string" && r !== "" || typeof r == "number" || typeof r == "bigint")
        return r = Xi(
          "" + r,
          m.mode,
          v
        ), r.return = m, r;
      if (typeof r == "object" && r !== null) {
        switch (r.$$typeof) {
          case ql:
            return v = su(
              r.type,
              r.key,
              r.props,
              null,
              m.mode,
              v
            ), rn(v, r), v.return = m, v;
          case Nl:
            return r = Qi(
              r,
              m.mode,
              v
            ), r.return = m, r;
          case _l:
            return r = Za(r), N(m, r, v);
        }
        if (V(r) || zl(r))
          return r = Ya(
            r,
            m.mode,
            v,
            null
          ), r.return = m, r;
        if (typeof r.then == "function")
          return N(m, yu(r), v);
        if (r.$$typeof === gl)
          return N(
            m,
            du(m, r),
            v
          );
        pu(m, r);
      }
      return null;
    }
    function p(m, r, v, A) {
      var H = r !== null ? r.key : null;
      if (typeof v == "string" && v !== "" || typeof v == "number" || typeof v == "bigint")
        return H !== null ? null : c(m, r, "" + v, A);
      if (typeof v == "object" && v !== null) {
        switch (v.$$typeof) {
          case ql:
            return v.key === H ? s(m, r, v, A) : null;
          case Nl:
            return v.key === H ? y(m, r, v, A) : null;
          case _l:
            return v = Za(v), p(m, r, v, A);
        }
        if (V(v) || zl(v))
          return H !== null ? null : x(m, r, v, A, null);
        if (typeof v.then == "function")
          return p(
            m,
            r,
            yu(v),
            A
          );
        if (v.$$typeof === gl)
          return p(
            m,
            r,
            du(m, v),
            A
          );
        pu(m, v);
      }
      return null;
    }
    function b(m, r, v, A, H) {
      if (typeof A == "string" && A !== "" || typeof A == "number" || typeof A == "bigint")
        return m = m.get(v) || null, c(r, m, "" + A, H);
      if (typeof A == "object" && A !== null) {
        switch (A.$$typeof) {
          case ql:
            return m = m.get(
              A.key === null ? v : A.key
            ) || null, s(r, m, A, H);
          case Nl:
            return m = m.get(
              A.key === null ? v : A.key
            ) || null, y(r, m, A, H);
          case _l:
            return A = Za(A), b(
              m,
              r,
              v,
              A,
              H
            );
        }
        if (V(A) || zl(A))
          return m = m.get(v) || null, x(r, m, A, H, null);
        if (typeof A.then == "function")
          return b(
            m,
            r,
            v,
            yu(A),
            H
          );
        if (A.$$typeof === gl)
          return b(
            m,
            r,
            v,
            du(r, A),
            H
          );
        pu(r, A);
      }
      return null;
    }
    function M(m, r, v, A) {
      for (var H = null, al = null, C = r, J = r = 0, I = null; C !== null && J < v.length; J++) {
        C.index > J ? (I = C, C = null) : I = C.sibling;
        var el = p(
          m,
          C,
          v[J],
          A
        );
        if (el === null) {
          C === null && (C = I);
          break;
        }
        l && C && el.alternate === null && t(m, C), r = u(el, r, J), al === null ? H = el : al.sibling = el, al = el, C = I;
      }
      if (J === v.length)
        return a(m, C), P && Vt(m, J), H;
      if (C === null) {
        for (; J < v.length; J++)
          C = N(m, v[J], A), C !== null && (r = u(
            C,
            r,
            J
          ), al === null ? H = C : al.sibling = C, al = C);
        return P && Vt(m, J), H;
      }
      for (C = e(C); J < v.length; J++)
        I = b(
          C,
          m,
          J,
          v[J],
          A
        ), I !== null && (l && I.alternate !== null && C.delete(
          I.key === null ? J : I.key
        ), r = u(
          I,
          r,
          J
        ), al === null ? H = I : al.sibling = I, al = I);
      return l && C.forEach(function(Da) {
        return t(m, Da);
      }), P && Vt(m, J), H;
    }
    function Y(m, r, v, A) {
      if (v == null) throw Error(o(151));
      for (var H = null, al = null, C = r, J = r = 0, I = null, el = v.next(); C !== null && !el.done; J++, el = v.next()) {
        C.index > J ? (I = C, C = null) : I = C.sibling;
        var Da = p(m, C, el.value, A);
        if (Da === null) {
          C === null && (C = I);
          break;
        }
        l && C && Da.alternate === null && t(m, C), r = u(Da, r, J), al === null ? H = Da : al.sibling = Da, al = Da, C = I;
      }
      if (el.done)
        return a(m, C), P && Vt(m, J), H;
      if (C === null) {
        for (; !el.done; J++, el = v.next())
          el = N(m, el.value, A), el !== null && (r = u(el, r, J), al === null ? H = el : al.sibling = el, al = el);
        return P && Vt(m, J), H;
      }
      for (C = e(C); !el.done; J++, el = v.next())
        el = b(C, m, J, el.value, A), el !== null && (l && el.alternate !== null && C.delete(el.key === null ? J : el.key), r = u(el, r, J), al === null ? H = el : al.sibling = el, al = el);
      return l && C.forEach(function(ym) {
        return t(m, ym);
      }), P && Vt(m, J), H;
    }
    function pl(m, r, v, A) {
      if (typeof v == "object" && v !== null && v.type === ul && v.key === null && (v = v.props.children), typeof v == "object" && v !== null) {
        switch (v.$$typeof) {
          case ql:
            l: {
              for (var H = v.key; r !== null; ) {
                if (r.key === H) {
                  if (H = v.type, H === ul) {
                    if (r.tag === 7) {
                      a(
                        m,
                        r.sibling
                      ), A = n(
                        r,
                        v.props.children
                      ), A.return = m, m = A;
                      break l;
                    }
                  } else if (r.elementType === H || typeof H == "object" && H !== null && H.$$typeof === _l && Za(H) === r.type) {
                    a(
                      m,
                      r.sibling
                    ), A = n(r, v.props), rn(A, v), A.return = m, m = A;
                    break l;
                  }
                  a(m, r);
                  break;
                } else t(m, r);
                r = r.sibling;
              }
              v.type === ul ? (A = Ya(
                v.props.children,
                m.mode,
                A,
                v.key
              ), A.return = m, m = A) : (A = su(
                v.type,
                v.key,
                v.props,
                null,
                m.mode,
                A
              ), rn(A, v), A.return = m, m = A);
            }
            return i(m);
          case Nl:
            l: {
              for (H = v.key; r !== null; ) {
                if (r.key === H)
                  if (r.tag === 4 && r.stateNode.containerInfo === v.containerInfo && r.stateNode.implementation === v.implementation) {
                    a(
                      m,
                      r.sibling
                    ), A = n(r, v.children || []), A.return = m, m = A;
                    break l;
                  } else {
                    a(m, r);
                    break;
                  }
                else t(m, r);
                r = r.sibling;
              }
              A = Qi(v, m.mode, A), A.return = m, m = A;
            }
            return i(m);
          case _l:
            return v = Za(v), pl(
              m,
              r,
              v,
              A
            );
        }
        if (V(v))
          return M(
            m,
            r,
            v,
            A
          );
        if (zl(v)) {
          if (H = zl(v), typeof H != "function") throw Error(o(150));
          return v = H.call(v), Y(
            m,
            r,
            v,
            A
          );
        }
        if (typeof v.then == "function")
          return pl(
            m,
            r,
            yu(v),
            A
          );
        if (v.$$typeof === gl)
          return pl(
            m,
            r,
            du(m, v),
            A
          );
        pu(m, v);
      }
      return typeof v == "string" && v !== "" || typeof v == "number" || typeof v == "bigint" ? (v = "" + v, r !== null && r.tag === 6 ? (a(m, r.sibling), A = n(r, v), A.return = m, m = A) : (a(m, r), A = Xi(v, m.mode, A), A.return = m, m = A), i(m)) : a(m, r);
    }
    return function(m, r, v, A) {
      try {
        on = 0;
        var H = pl(
          m,
          r,
          v,
          A
        );
        return xe = null, H;
      } catch (C) {
        if (C === Ee || C === mu) throw C;
        var al = ht(29, C, null, m.mode);
        return al.lanes = A, al.return = m, al;
      }
    };
  }
  var Ka = Ks(!0), ws = Ks(!1), ha = !1;
  function lc(l) {
    l.updateQueue = {
      baseState: l.memoizedState,
      firstBaseUpdate: null,
      lastBaseUpdate: null,
      shared: { pending: null, lanes: 0, hiddenCallbacks: null },
      callbacks: null
    };
  }
  function tc(l, t) {
    l = l.updateQueue, t.updateQueue === l && (t.updateQueue = {
      baseState: l.baseState,
      firstBaseUpdate: l.firstBaseUpdate,
      lastBaseUpdate: l.lastBaseUpdate,
      shared: l.shared,
      callbacks: null
    });
  }
  function ma(l) {
    return { lane: l, tag: 0, payload: null, callback: null, next: null };
  }
  function va(l, t, a) {
    var e = l.updateQueue;
    if (e === null) return null;
    if (e = e.shared, (il & 2) !== 0) {
      var n = e.pending;
      return n === null ? t.next = t : (t.next = n.next, n.next = t), e.pending = t, t = fu(l), Us(l, null, a), t;
    }
    return cu(l, e, t, a), fu(l);
  }
  function dn(l, t, a) {
    if (t = t.updateQueue, t !== null && (t = t.shared, (a & 4194048) !== 0)) {
      var e = t.lanes;
      e &= l.pendingLanes, a |= e, t.lanes = a, qf(l, a);
    }
  }
  function ac(l, t) {
    var a = l.updateQueue, e = l.alternate;
    if (e !== null && (e = e.updateQueue, a === e)) {
      var n = null, u = null;
      if (a = a.firstBaseUpdate, a !== null) {
        do {
          var i = {
            lane: a.lane,
            tag: a.tag,
            payload: a.payload,
            callback: null,
            next: null
          };
          u === null ? n = u = i : u = u.next = i, a = a.next;
        } while (a !== null);
        u === null ? n = u = t : u = u.next = t;
      } else n = u = t;
      a = {
        baseState: e.baseState,
        firstBaseUpdate: n,
        lastBaseUpdate: u,
        shared: e.shared,
        callbacks: e.callbacks
      }, l.updateQueue = a;
      return;
    }
    l = a.lastBaseUpdate, l === null ? a.firstBaseUpdate = t : l.next = t, a.lastBaseUpdate = t;
  }
  var ec = !1;
  function hn() {
    if (ec) {
      var l = Se;
      if (l !== null) throw l;
    }
  }
  function mn(l, t, a, e) {
    ec = !1;
    var n = l.updateQueue;
    ha = !1;
    var u = n.firstBaseUpdate, i = n.lastBaseUpdate, c = n.shared.pending;
    if (c !== null) {
      n.shared.pending = null;
      var s = c, y = s.next;
      s.next = null, i === null ? u = y : i.next = y, i = s;
      var x = l.alternate;
      x !== null && (x = x.updateQueue, c = x.lastBaseUpdate, c !== i && (c === null ? x.firstBaseUpdate = y : c.next = y, x.lastBaseUpdate = s));
    }
    if (u !== null) {
      var N = n.baseState;
      i = 0, x = y = s = null, c = u;
      do {
        var p = c.lane & -536870913, b = p !== c.lane;
        if (b ? (F & p) === p : (e & p) === p) {
          p !== 0 && p === be && (ec = !0), x !== null && (x = x.next = {
            lane: 0,
            tag: c.tag,
            payload: c.payload,
            callback: null,
            next: null
          });
          l: {
            var M = l, Y = c;
            p = t;
            var pl = a;
            switch (Y.tag) {
              case 1:
                if (M = Y.payload, typeof M == "function") {
                  N = M.call(pl, N, p);
                  break l;
                }
                N = M;
                break l;
              case 3:
                M.flags = M.flags & -65537 | 128;
              case 0:
                if (M = Y.payload, p = typeof M == "function" ? M.call(pl, N, p) : M, p == null) break l;
                N = j({}, N, p);
                break l;
              case 2:
                ha = !0;
            }
          }
          p = c.callback, p !== null && (l.flags |= 64, b && (l.flags |= 8192), b = n.callbacks, b === null ? n.callbacks = [p] : b.push(p));
        } else
          b = {
            lane: p,
            tag: c.tag,
            payload: c.payload,
            callback: c.callback,
            next: null
          }, x === null ? (y = x = b, s = N) : x = x.next = b, i |= p;
        if (c = c.next, c === null) {
          if (c = n.shared.pending, c === null)
            break;
          b = c, c = b.next, b.next = null, n.lastBaseUpdate = b, n.shared.pending = null;
        }
      } while (!0);
      x === null && (s = N), n.baseState = s, n.firstBaseUpdate = y, n.lastBaseUpdate = x, u === null && (n.shared.lanes = 0), Sa |= i, l.lanes = i, l.memoizedState = N;
    }
  }
  function Js(l, t) {
    if (typeof l != "function")
      throw Error(o(191, l));
    l.call(t);
  }
  function ks(l, t) {
    var a = l.callbacks;
    if (a !== null)
      for (l.callbacks = null, l = 0; l < a.length; l++)
        Js(a[l], t);
  }
  var Ae = d(null), gu = d(0);
  function Ws(l, t) {
    l = ta, O(gu, l), O(Ae, t), ta = l | t.baseLanes;
  }
  function nc() {
    O(gu, ta), O(Ae, Ae.current);
  }
  function uc() {
    ta = gu.current, z(Ae), z(gu);
  }
  var mt = d(null), _t = null;
  function ya(l) {
    var t = l.alternate;
    O(Ml, Ml.current & 1), O(mt, l), _t === null && (t === null || Ae.current !== null || t.memoizedState !== null) && (_t = l);
  }
  function ic(l) {
    O(Ml, Ml.current), O(mt, l), _t === null && (_t = l);
  }
  function $s(l) {
    l.tag === 22 ? (O(Ml, Ml.current), O(mt, l), _t === null && (_t = l)) : pa();
  }
  function pa() {
    O(Ml, Ml.current), O(mt, mt.current);
  }
  function vt(l) {
    z(mt), _t === l && (_t = null), z(Ml);
  }
  var Ml = d(0);
  function bu(l) {
    for (var t = l; t !== null; ) {
      if (t.tag === 13) {
        var a = t.memoizedState;
        if (a !== null && (a = a.dehydrated, a === null || hf(a) || mf(a)))
          return t;
      } else if (t.tag === 19 && (t.memoizedProps.revealOrder === "forwards" || t.memoizedProps.revealOrder === "backwards" || t.memoizedProps.revealOrder === "unstable_legacy-backwards" || t.memoizedProps.revealOrder === "together")) {
        if ((t.flags & 128) !== 0) return t;
      } else if (t.child !== null) {
        t.child.return = t, t = t.child;
        continue;
      }
      if (t === l) break;
      for (; t.sibling === null; ) {
        if (t.return === null || t.return === l) return null;
        t = t.return;
      }
      t.sibling.return = t.return, t = t.sibling;
    }
    return null;
  }
  var Jt = 0, w = null, vl = null, jl = null, Su = !1, Te = !1, wa = !1, Eu = 0, vn = 0, ze = null, ih = 0;
  function Ol() {
    throw Error(o(321));
  }
  function cc(l, t) {
    if (t === null) return !1;
    for (var a = 0; a < t.length && a < l.length; a++)
      if (!dt(l[a], t[a])) return !1;
    return !0;
  }
  function fc(l, t, a, e, n, u) {
    return Jt = u, w = t, t.memoizedState = null, t.updateQueue = null, t.lanes = 0, E.H = l === null || l.memoizedState === null ? jo : Ac, wa = !1, u = a(e, n), wa = !1, Te && (u = Is(
      t,
      a,
      e,
      n
    )), Fs(l), u;
  }
  function Fs(l) {
    E.H = gn;
    var t = vl !== null && vl.next !== null;
    if (Jt = 0, jl = vl = w = null, Su = !1, vn = 0, ze = null, t) throw Error(o(300));
    l === null || Hl || (l = l.dependencies, l !== null && ru(l) && (Hl = !0));
  }
  function Is(l, t, a, e) {
    w = l;
    var n = 0;
    do {
      if (Te && (ze = null), vn = 0, Te = !1, 25 <= n) throw Error(o(301));
      if (n += 1, jl = vl = null, l.updateQueue != null) {
        var u = l.updateQueue;
        u.lastEffect = null, u.events = null, u.stores = null, u.memoCache != null && (u.memoCache.index = 0);
      }
      E.H = Ho, u = t(a, e);
    } while (Te);
    return u;
  }
  function ch() {
    var l = E.H, t = l.useState()[0];
    return t = typeof t.then == "function" ? yn(t) : t, l = l.useState()[0], (vl !== null ? vl.memoizedState : null) !== l && (w.flags |= 1024), t;
  }
  function sc() {
    var l = Eu !== 0;
    return Eu = 0, l;
  }
  function oc(l, t, a) {
    t.updateQueue = l.updateQueue, t.flags &= -2053, l.lanes &= ~a;
  }
  function rc(l) {
    if (Su) {
      for (l = l.memoizedState; l !== null; ) {
        var t = l.queue;
        t !== null && (t.pending = null), l = l.next;
      }
      Su = !1;
    }
    Jt = 0, jl = vl = w = null, Te = !1, vn = Eu = 0, ze = null;
  }
  function Il() {
    var l = {
      memoizedState: null,
      baseState: null,
      baseQueue: null,
      queue: null,
      next: null
    };
    return jl === null ? w.memoizedState = jl = l : jl = jl.next = l, jl;
  }
  function Rl() {
    if (vl === null) {
      var l = w.alternate;
      l = l !== null ? l.memoizedState : null;
    } else l = vl.next;
    var t = jl === null ? w.memoizedState : jl.next;
    if (t !== null)
      jl = t, vl = l;
    else {
      if (l === null)
        throw w.alternate === null ? Error(o(467)) : Error(o(310));
      vl = l, l = {
        memoizedState: vl.memoizedState,
        baseState: vl.baseState,
        baseQueue: vl.baseQueue,
        queue: vl.queue,
        next: null
      }, jl === null ? w.memoizedState = jl = l : jl = jl.next = l;
    }
    return jl;
  }
  function xu() {
    return { lastEffect: null, events: null, stores: null, memoCache: null };
  }
  function yn(l) {
    var t = vn;
    return vn += 1, ze === null && (ze = []), l = Qs(ze, l, t), t = w, (jl === null ? t.memoizedState : jl.next) === null && (t = t.alternate, E.H = t === null || t.memoizedState === null ? jo : Ac), l;
  }
  function Au(l) {
    if (l !== null && typeof l == "object") {
      if (typeof l.then == "function") return yn(l);
      if (l.$$typeof === gl) return wl(l);
    }
    throw Error(o(438, String(l)));
  }
  function dc(l) {
    var t = null, a = w.updateQueue;
    if (a !== null && (t = a.memoCache), t == null) {
      var e = w.alternate;
      e !== null && (e = e.updateQueue, e !== null && (e = e.memoCache, e != null && (t = {
        data: e.data.map(function(n) {
          return n.slice();
        }),
        index: 0
      })));
    }
    if (t == null && (t = { data: [], index: 0 }), a === null && (a = xu(), w.updateQueue = a), a.memoCache = t, a = t.data[t.index], a === void 0)
      for (a = t.data[t.index] = Array(l), e = 0; e < l; e++)
        a[e] = $l;
    return t.index++, a;
  }
  function kt(l, t) {
    return typeof t == "function" ? t(l) : t;
  }
  function Tu(l) {
    var t = Rl();
    return hc(t, vl, l);
  }
  function hc(l, t, a) {
    var e = l.queue;
    if (e === null) throw Error(o(311));
    e.lastRenderedReducer = a;
    var n = l.baseQueue, u = e.pending;
    if (u !== null) {
      if (n !== null) {
        var i = n.next;
        n.next = u.next, u.next = i;
      }
      t.baseQueue = n = u, e.pending = null;
    }
    if (u = l.baseState, n === null) l.memoizedState = u;
    else {
      t = n.next;
      var c = i = null, s = null, y = t, x = !1;
      do {
        var N = y.lane & -536870913;
        if (N !== y.lane ? (F & N) === N : (Jt & N) === N) {
          var p = y.revertLane;
          if (p === 0)
            s !== null && (s = s.next = {
              lane: 0,
              revertLane: 0,
              gesture: null,
              action: y.action,
              hasEagerState: y.hasEagerState,
              eagerState: y.eagerState,
              next: null
            }), N === be && (x = !0);
          else if ((Jt & p) === p) {
            y = y.next, p === be && (x = !0);
            continue;
          } else
            N = {
              lane: 0,
              revertLane: y.revertLane,
              gesture: null,
              action: y.action,
              hasEagerState: y.hasEagerState,
              eagerState: y.eagerState,
              next: null
            }, s === null ? (c = s = N, i = u) : s = s.next = N, w.lanes |= p, Sa |= p;
          N = y.action, wa && a(u, N), u = y.hasEagerState ? y.eagerState : a(u, N);
        } else
          p = {
            lane: N,
            revertLane: y.revertLane,
            gesture: y.gesture,
            action: y.action,
            hasEagerState: y.hasEagerState,
            eagerState: y.eagerState,
            next: null
          }, s === null ? (c = s = p, i = u) : s = s.next = p, w.lanes |= N, Sa |= N;
        y = y.next;
      } while (y !== null && y !== t);
      if (s === null ? i = u : s.next = c, !dt(u, l.memoizedState) && (Hl = !0, x && (a = Se, a !== null)))
        throw a;
      l.memoizedState = u, l.baseState = i, l.baseQueue = s, e.lastRenderedState = u;
    }
    return n === null && (e.lanes = 0), [l.memoizedState, e.dispatch];
  }
  function mc(l) {
    var t = Rl(), a = t.queue;
    if (a === null) throw Error(o(311));
    a.lastRenderedReducer = l;
    var e = a.dispatch, n = a.pending, u = t.memoizedState;
    if (n !== null) {
      a.pending = null;
      var i = n = n.next;
      do
        u = l(u, i.action), i = i.next;
      while (i !== n);
      dt(u, t.memoizedState) || (Hl = !0), t.memoizedState = u, t.baseQueue === null && (t.baseState = u), a.lastRenderedState = u;
    }
    return [u, e];
  }
  function Ps(l, t, a) {
    var e = w, n = Rl(), u = P;
    if (u) {
      if (a === void 0) throw Error(o(407));
      a = a();
    } else a = t();
    var i = !dt(
      (vl || n).memoizedState,
      a
    );
    if (i && (n.memoizedState = a, Hl = !0), n = n.queue, pc(ao.bind(null, e, n, l), [
      l
    ]), n.getSnapshot !== t || i || jl !== null && jl.memoizedState.tag & 1) {
      if (e.flags |= 2048, Ne(
        9,
        { destroy: void 0 },
        to.bind(
          null,
          e,
          n,
          a,
          t
        ),
        null
      ), bl === null) throw Error(o(349));
      u || (Jt & 127) !== 0 || lo(e, t, a);
    }
    return a;
  }
  function lo(l, t, a) {
    l.flags |= 16384, l = { getSnapshot: t, value: a }, t = w.updateQueue, t === null ? (t = xu(), w.updateQueue = t, t.stores = [l]) : (a = t.stores, a === null ? t.stores = [l] : a.push(l));
  }
  function to(l, t, a, e) {
    t.value = a, t.getSnapshot = e, eo(t) && no(l);
  }
  function ao(l, t, a) {
    return a(function() {
      eo(t) && no(l);
    });
  }
  function eo(l) {
    var t = l.getSnapshot;
    l = l.value;
    try {
      var a = t();
      return !dt(l, a);
    } catch {
      return !0;
    }
  }
  function no(l) {
    var t = qa(l, 2);
    t !== null && ct(t, l, 2);
  }
  function vc(l) {
    var t = Il();
    if (typeof l == "function") {
      var a = l;
      if (l = a(), wa) {
        ia(!0);
        try {
          a();
        } finally {
          ia(!1);
        }
      }
    }
    return t.memoizedState = t.baseState = l, t.queue = {
      pending: null,
      lanes: 0,
      dispatch: null,
      lastRenderedReducer: kt,
      lastRenderedState: l
    }, t;
  }
  function uo(l, t, a, e) {
    return l.baseState = a, hc(
      l,
      vl,
      typeof e == "function" ? e : kt
    );
  }
  function fh(l, t, a, e, n) {
    if (_u(l)) throw Error(o(485));
    if (l = t.action, l !== null) {
      var u = {
        payload: n,
        action: l,
        next: null,
        isTransition: !0,
        status: "pending",
        value: null,
        reason: null,
        listeners: [],
        then: function(i) {
          u.listeners.push(i);
        }
      };
      E.T !== null ? a(!0) : u.isTransition = !1, e(u), a = t.pending, a === null ? (u.next = t.pending = u, io(t, u)) : (u.next = a.next, t.pending = a.next = u);
    }
  }
  function io(l, t) {
    var a = t.action, e = t.payload, n = l.state;
    if (t.isTransition) {
      var u = E.T, i = {};
      E.T = i;
      try {
        var c = a(n, e), s = E.S;
        s !== null && s(i, c), co(l, t, c);
      } catch (y) {
        yc(l, t, y);
      } finally {
        u !== null && i.types !== null && (u.types = i.types), E.T = u;
      }
    } else
      try {
        u = a(n, e), co(l, t, u);
      } catch (y) {
        yc(l, t, y);
      }
  }
  function co(l, t, a) {
    a !== null && typeof a == "object" && typeof a.then == "function" ? a.then(
      function(e) {
        fo(l, t, e);
      },
      function(e) {
        return yc(l, t, e);
      }
    ) : fo(l, t, a);
  }
  function fo(l, t, a) {
    t.status = "fulfilled", t.value = a, so(t), l.state = a, t = l.pending, t !== null && (a = t.next, a === t ? l.pending = null : (a = a.next, t.next = a, io(l, a)));
  }
  function yc(l, t, a) {
    var e = l.pending;
    if (l.pending = null, e !== null) {
      e = e.next;
      do
        t.status = "rejected", t.reason = a, so(t), t = t.next;
      while (t !== e);
    }
    l.action = null;
  }
  function so(l) {
    l = l.listeners;
    for (var t = 0; t < l.length; t++) (0, l[t])();
  }
  function oo(l, t) {
    return t;
  }
  function ro(l, t) {
    if (P) {
      var a = bl.formState;
      if (a !== null) {
        l: {
          var e = w;
          if (P) {
            if (Sl) {
              t: {
                for (var n = Sl, u = Nt; n.nodeType !== 8; ) {
                  if (!u) {
                    n = null;
                    break t;
                  }
                  if (n = Ot(
                    n.nextSibling
                  ), n === null) {
                    n = null;
                    break t;
                  }
                }
                u = n.data, n = u === "F!" || u === "F" ? n : null;
              }
              if (n) {
                Sl = Ot(
                  n.nextSibling
                ), e = n.data === "F!";
                break l;
              }
            }
            ra(e);
          }
          e = !1;
        }
        e && (t = a[0]);
      }
    }
    return a = Il(), a.memoizedState = a.baseState = t, e = {
      pending: null,
      lanes: 0,
      dispatch: null,
      lastRenderedReducer: oo,
      lastRenderedState: t
    }, a.queue = e, a = Mo.bind(
      null,
      w,
      e
    ), e.dispatch = a, e = vc(!1), u = xc.bind(
      null,
      w,
      !1,
      e.queue
    ), e = Il(), n = {
      state: t,
      dispatch: null,
      action: l,
      pending: null
    }, e.queue = n, a = fh.bind(
      null,
      w,
      n,
      u,
      a
    ), n.dispatch = a, e.memoizedState = l, [t, a, !1];
  }
  function ho(l) {
    var t = Rl();
    return mo(t, vl, l);
  }
  function mo(l, t, a) {
    if (t = hc(
      l,
      t,
      oo
    )[0], l = Tu(kt)[0], typeof t == "object" && t !== null && typeof t.then == "function")
      try {
        var e = yn(t);
      } catch (i) {
        throw i === Ee ? mu : i;
      }
    else e = t;
    t = Rl();
    var n = t.queue, u = n.dispatch;
    return a !== t.memoizedState && (w.flags |= 2048, Ne(
      9,
      { destroy: void 0 },
      sh.bind(null, n, a),
      null
    )), [e, u, l];
  }
  function sh(l, t) {
    l.action = t;
  }
  function vo(l) {
    var t = Rl(), a = vl;
    if (a !== null)
      return mo(t, a, l);
    Rl(), t = t.memoizedState, a = Rl();
    var e = a.queue.dispatch;
    return a.memoizedState = l, [t, e, !1];
  }
  function Ne(l, t, a, e) {
    return l = { tag: l, create: a, deps: e, inst: t, next: null }, t = w.updateQueue, t === null && (t = xu(), w.updateQueue = t), a = t.lastEffect, a === null ? t.lastEffect = l.next = l : (e = a.next, a.next = l, l.next = e, t.lastEffect = l), l;
  }
  function yo() {
    return Rl().memoizedState;
  }
  function zu(l, t, a, e) {
    var n = Il();
    w.flags |= l, n.memoizedState = Ne(
      1 | t,
      { destroy: void 0 },
      a,
      e === void 0 ? null : e
    );
  }
  function Nu(l, t, a, e) {
    var n = Rl();
    e = e === void 0 ? null : e;
    var u = n.memoizedState.inst;
    vl !== null && e !== null && cc(e, vl.memoizedState.deps) ? n.memoizedState = Ne(t, u, a, e) : (w.flags |= l, n.memoizedState = Ne(
      1 | t,
      u,
      a,
      e
    ));
  }
  function po(l, t) {
    zu(8390656, 8, l, t);
  }
  function pc(l, t) {
    Nu(2048, 8, l, t);
  }
  function oh(l) {
    w.flags |= 4;
    var t = w.updateQueue;
    if (t === null)
      t = xu(), w.updateQueue = t, t.events = [l];
    else {
      var a = t.events;
      a === null ? t.events = [l] : a.push(l);
    }
  }
  function go(l) {
    var t = Rl().memoizedState;
    return oh({ ref: t, nextImpl: l }), function() {
      if ((il & 2) !== 0) throw Error(o(440));
      return t.impl.apply(void 0, arguments);
    };
  }
  function bo(l, t) {
    return Nu(4, 2, l, t);
  }
  function So(l, t) {
    return Nu(4, 4, l, t);
  }
  function Eo(l, t) {
    if (typeof t == "function") {
      l = l();
      var a = t(l);
      return function() {
        typeof a == "function" ? a() : t(null);
      };
    }
    if (t != null)
      return l = l(), t.current = l, function() {
        t.current = null;
      };
  }
  function xo(l, t, a) {
    a = a != null ? a.concat([l]) : null, Nu(4, 4, Eo.bind(null, t, l), a);
  }
  function gc() {
  }
  function Ao(l, t) {
    var a = Rl();
    t = t === void 0 ? null : t;
    var e = a.memoizedState;
    return t !== null && cc(t, e[1]) ? e[0] : (a.memoizedState = [l, t], l);
  }
  function To(l, t) {
    var a = Rl();
    t = t === void 0 ? null : t;
    var e = a.memoizedState;
    if (t !== null && cc(t, e[1]))
      return e[0];
    if (e = l(), wa) {
      ia(!0);
      try {
        l();
      } finally {
        ia(!1);
      }
    }
    return a.memoizedState = [e, t], e;
  }
  function bc(l, t, a) {
    return a === void 0 || (Jt & 1073741824) !== 0 && (F & 261930) === 0 ? l.memoizedState = t : (l.memoizedState = a, l = zr(), w.lanes |= l, Sa |= l, a);
  }
  function zo(l, t, a, e) {
    return dt(a, t) ? a : Ae.current !== null ? (l = bc(l, a, e), dt(l, t) || (Hl = !0), l) : (Jt & 42) === 0 || (Jt & 1073741824) !== 0 && (F & 261930) === 0 ? (Hl = !0, l.memoizedState = a) : (l = zr(), w.lanes |= l, Sa |= l, t);
  }
  function No(l, t, a, e, n) {
    var u = _.p;
    _.p = u !== 0 && 8 > u ? u : 8;
    var i = E.T, c = {};
    E.T = c, xc(l, !1, t, a);
    try {
      var s = n(), y = E.S;
      if (y !== null && y(c, s), s !== null && typeof s == "object" && typeof s.then == "function") {
        var x = uh(
          s,
          e
        );
        pn(
          l,
          t,
          x,
          gt(l)
        );
      } else
        pn(
          l,
          t,
          e,
          gt(l)
        );
    } catch (N) {
      pn(
        l,
        t,
        { then: function() {
        }, status: "rejected", reason: N },
        gt()
      );
    } finally {
      _.p = u, i !== null && c.types !== null && (i.types = c.types), E.T = i;
    }
  }
  function rh() {
  }
  function Sc(l, t, a, e) {
    if (l.tag !== 5) throw Error(o(476));
    var n = _o(l).queue;
    No(
      l,
      n,
      t,
      q,
      a === null ? rh : function() {
        return Oo(l), a(e);
      }
    );
  }
  function _o(l) {
    var t = l.memoizedState;
    if (t !== null) return t;
    t = {
      memoizedState: q,
      baseState: q,
      baseQueue: null,
      queue: {
        pending: null,
        lanes: 0,
        dispatch: null,
        lastRenderedReducer: kt,
        lastRenderedState: q
      },
      next: null
    };
    var a = {};
    return t.next = {
      memoizedState: a,
      baseState: a,
      baseQueue: null,
      queue: {
        pending: null,
        lanes: 0,
        dispatch: null,
        lastRenderedReducer: kt,
        lastRenderedState: a
      },
      next: null
    }, l.memoizedState = t, l = l.alternate, l !== null && (l.memoizedState = t), t;
  }
  function Oo(l) {
    var t = _o(l);
    t.next === null && (t = l.alternate.memoizedState), pn(
      l,
      t.next.queue,
      {},
      gt()
    );
  }
  function Ec() {
    return wl(jn);
  }
  function Uo() {
    return Rl().memoizedState;
  }
  function Do() {
    return Rl().memoizedState;
  }
  function dh(l) {
    for (var t = l.return; t !== null; ) {
      switch (t.tag) {
        case 24:
        case 3:
          var a = gt();
          l = ma(a);
          var e = va(t, l, a);
          e !== null && (ct(e, t, a), dn(e, t, a)), t = { cache: $i() }, l.payload = t;
          return;
      }
      t = t.return;
    }
  }
  function hh(l, t, a) {
    var e = gt();
    a = {
      lane: e,
      revertLane: 0,
      gesture: null,
      action: a,
      hasEagerState: !1,
      eagerState: null,
      next: null
    }, _u(l) ? Ro(t, a) : (a = Li(l, t, a, e), a !== null && (ct(a, l, e), Co(a, t, e)));
  }
  function Mo(l, t, a) {
    var e = gt();
    pn(l, t, a, e);
  }
  function pn(l, t, a, e) {
    var n = {
      lane: e,
      revertLane: 0,
      gesture: null,
      action: a,
      hasEagerState: !1,
      eagerState: null,
      next: null
    };
    if (_u(l)) Ro(t, n);
    else {
      var u = l.alternate;
      if (l.lanes === 0 && (u === null || u.lanes === 0) && (u = t.lastRenderedReducer, u !== null))
        try {
          var i = t.lastRenderedState, c = u(i, a);
          if (n.hasEagerState = !0, n.eagerState = c, dt(c, i))
            return cu(l, t, n, 0), bl === null && iu(), !1;
        } catch {
        }
      if (a = Li(l, t, n, e), a !== null)
        return ct(a, l, e), Co(a, t, e), !0;
    }
    return !1;
  }
  function xc(l, t, a, e) {
    if (e = {
      lane: 2,
      revertLane: lf(),
      gesture: null,
      action: e,
      hasEagerState: !1,
      eagerState: null,
      next: null
    }, _u(l)) {
      if (t) throw Error(o(479));
    } else
      t = Li(
        l,
        a,
        e,
        2
      ), t !== null && ct(t, l, 2);
  }
  function _u(l) {
    var t = l.alternate;
    return l === w || t !== null && t === w;
  }
  function Ro(l, t) {
    Te = Su = !0;
    var a = l.pending;
    a === null ? t.next = t : (t.next = a.next, a.next = t), l.pending = t;
  }
  function Co(l, t, a) {
    if ((a & 4194048) !== 0) {
      var e = t.lanes;
      e &= l.pendingLanes, a |= e, t.lanes = a, qf(l, a);
    }
  }
  var gn = {
    readContext: wl,
    use: Au,
    useCallback: Ol,
    useContext: Ol,
    useEffect: Ol,
    useImperativeHandle: Ol,
    useLayoutEffect: Ol,
    useInsertionEffect: Ol,
    useMemo: Ol,
    useReducer: Ol,
    useRef: Ol,
    useState: Ol,
    useDebugValue: Ol,
    useDeferredValue: Ol,
    useTransition: Ol,
    useSyncExternalStore: Ol,
    useId: Ol,
    useHostTransitionStatus: Ol,
    useFormState: Ol,
    useActionState: Ol,
    useOptimistic: Ol,
    useMemoCache: Ol,
    useCacheRefresh: Ol
  };
  gn.useEffectEvent = Ol;
  var jo = {
    readContext: wl,
    use: Au,
    useCallback: function(l, t) {
      return Il().memoizedState = [
        l,
        t === void 0 ? null : t
      ], l;
    },
    useContext: wl,
    useEffect: po,
    useImperativeHandle: function(l, t, a) {
      a = a != null ? a.concat([l]) : null, zu(
        4194308,
        4,
        Eo.bind(null, t, l),
        a
      );
    },
    useLayoutEffect: function(l, t) {
      return zu(4194308, 4, l, t);
    },
    useInsertionEffect: function(l, t) {
      zu(4, 2, l, t);
    },
    useMemo: function(l, t) {
      var a = Il();
      t = t === void 0 ? null : t;
      var e = l();
      if (wa) {
        ia(!0);
        try {
          l();
        } finally {
          ia(!1);
        }
      }
      return a.memoizedState = [e, t], e;
    },
    useReducer: function(l, t, a) {
      var e = Il();
      if (a !== void 0) {
        var n = a(t);
        if (wa) {
          ia(!0);
          try {
            a(t);
          } finally {
            ia(!1);
          }
        }
      } else n = t;
      return e.memoizedState = e.baseState = n, l = {
        pending: null,
        lanes: 0,
        dispatch: null,
        lastRenderedReducer: l,
        lastRenderedState: n
      }, e.queue = l, l = l.dispatch = hh.bind(
        null,
        w,
        l
      ), [e.memoizedState, l];
    },
    useRef: function(l) {
      var t = Il();
      return l = { current: l }, t.memoizedState = l;
    },
    useState: function(l) {
      l = vc(l);
      var t = l.queue, a = Mo.bind(null, w, t);
      return t.dispatch = a, [l.memoizedState, a];
    },
    useDebugValue: gc,
    useDeferredValue: function(l, t) {
      var a = Il();
      return bc(a, l, t);
    },
    useTransition: function() {
      var l = vc(!1);
      return l = No.bind(
        null,
        w,
        l.queue,
        !0,
        !1
      ), Il().memoizedState = l, [!1, l];
    },
    useSyncExternalStore: function(l, t, a) {
      var e = w, n = Il();
      if (P) {
        if (a === void 0)
          throw Error(o(407));
        a = a();
      } else {
        if (a = t(), bl === null)
          throw Error(o(349));
        (F & 127) !== 0 || lo(e, t, a);
      }
      n.memoizedState = a;
      var u = { value: a, getSnapshot: t };
      return n.queue = u, po(ao.bind(null, e, u, l), [
        l
      ]), e.flags |= 2048, Ne(
        9,
        { destroy: void 0 },
        to.bind(
          null,
          e,
          u,
          a,
          t
        ),
        null
      ), a;
    },
    useId: function() {
      var l = Il(), t = bl.identifierPrefix;
      if (P) {
        var a = Bt, e = Ht;
        a = (e & ~(1 << 32 - rt(e) - 1)).toString(32) + a, t = "_" + t + "R_" + a, a = Eu++, 0 < a && (t += "H" + a.toString(32)), t += "_";
      } else
        a = ih++, t = "_" + t + "r_" + a.toString(32) + "_";
      return l.memoizedState = t;
    },
    useHostTransitionStatus: Ec,
    useFormState: ro,
    useActionState: ro,
    useOptimistic: function(l) {
      var t = Il();
      t.memoizedState = t.baseState = l;
      var a = {
        pending: null,
        lanes: 0,
        dispatch: null,
        lastRenderedReducer: null,
        lastRenderedState: null
      };
      return t.queue = a, t = xc.bind(
        null,
        w,
        !0,
        a
      ), a.dispatch = t, [l, t];
    },
    useMemoCache: dc,
    useCacheRefresh: function() {
      return Il().memoizedState = dh.bind(
        null,
        w
      );
    },
    useEffectEvent: function(l) {
      var t = Il(), a = { impl: l };
      return t.memoizedState = a, function() {
        if ((il & 2) !== 0)
          throw Error(o(440));
        return a.impl.apply(void 0, arguments);
      };
    }
  }, Ac = {
    readContext: wl,
    use: Au,
    useCallback: Ao,
    useContext: wl,
    useEffect: pc,
    useImperativeHandle: xo,
    useInsertionEffect: bo,
    useLayoutEffect: So,
    useMemo: To,
    useReducer: Tu,
    useRef: yo,
    useState: function() {
      return Tu(kt);
    },
    useDebugValue: gc,
    useDeferredValue: function(l, t) {
      var a = Rl();
      return zo(
        a,
        vl.memoizedState,
        l,
        t
      );
    },
    useTransition: function() {
      var l = Tu(kt)[0], t = Rl().memoizedState;
      return [
        typeof l == "boolean" ? l : yn(l),
        t
      ];
    },
    useSyncExternalStore: Ps,
    useId: Uo,
    useHostTransitionStatus: Ec,
    useFormState: ho,
    useActionState: ho,
    useOptimistic: function(l, t) {
      var a = Rl();
      return uo(a, vl, l, t);
    },
    useMemoCache: dc,
    useCacheRefresh: Do
  };
  Ac.useEffectEvent = go;
  var Ho = {
    readContext: wl,
    use: Au,
    useCallback: Ao,
    useContext: wl,
    useEffect: pc,
    useImperativeHandle: xo,
    useInsertionEffect: bo,
    useLayoutEffect: So,
    useMemo: To,
    useReducer: mc,
    useRef: yo,
    useState: function() {
      return mc(kt);
    },
    useDebugValue: gc,
    useDeferredValue: function(l, t) {
      var a = Rl();
      return vl === null ? bc(a, l, t) : zo(
        a,
        vl.memoizedState,
        l,
        t
      );
    },
    useTransition: function() {
      var l = mc(kt)[0], t = Rl().memoizedState;
      return [
        typeof l == "boolean" ? l : yn(l),
        t
      ];
    },
    useSyncExternalStore: Ps,
    useId: Uo,
    useHostTransitionStatus: Ec,
    useFormState: vo,
    useActionState: vo,
    useOptimistic: function(l, t) {
      var a = Rl();
      return vl !== null ? uo(a, vl, l, t) : (a.baseState = l, [l, a.queue.dispatch]);
    },
    useMemoCache: dc,
    useCacheRefresh: Do
  };
  Ho.useEffectEvent = go;
  function Tc(l, t, a, e) {
    t = l.memoizedState, a = a(e, t), a = a == null ? t : j({}, t, a), l.memoizedState = a, l.lanes === 0 && (l.updateQueue.baseState = a);
  }
  var zc = {
    enqueueSetState: function(l, t, a) {
      l = l._reactInternals;
      var e = gt(), n = ma(e);
      n.payload = t, a != null && (n.callback = a), t = va(l, n, e), t !== null && (ct(t, l, e), dn(t, l, e));
    },
    enqueueReplaceState: function(l, t, a) {
      l = l._reactInternals;
      var e = gt(), n = ma(e);
      n.tag = 1, n.payload = t, a != null && (n.callback = a), t = va(l, n, e), t !== null && (ct(t, l, e), dn(t, l, e));
    },
    enqueueForceUpdate: function(l, t) {
      l = l._reactInternals;
      var a = gt(), e = ma(a);
      e.tag = 2, t != null && (e.callback = t), t = va(l, e, a), t !== null && (ct(t, l, a), dn(t, l, a));
    }
  };
  function Bo(l, t, a, e, n, u, i) {
    return l = l.stateNode, typeof l.shouldComponentUpdate == "function" ? l.shouldComponentUpdate(e, u, i) : t.prototype && t.prototype.isPureReactComponent ? !en(a, e) || !en(n, u) : !0;
  }
  function qo(l, t, a, e) {
    l = t.state, typeof t.componentWillReceiveProps == "function" && t.componentWillReceiveProps(a, e), typeof t.UNSAFE_componentWillReceiveProps == "function" && t.UNSAFE_componentWillReceiveProps(a, e), t.state !== l && zc.enqueueReplaceState(t, t.state, null);
  }
  function Ja(l, t) {
    var a = t;
    if ("ref" in t) {
      a = {};
      for (var e in t)
        e !== "ref" && (a[e] = t[e]);
    }
    if (l = l.defaultProps) {
      a === t && (a = j({}, a));
      for (var n in l)
        a[n] === void 0 && (a[n] = l[n]);
    }
    return a;
  }
  function Yo(l) {
    uu(l);
  }
  function Lo(l) {
    console.error(l);
  }
  function Go(l) {
    uu(l);
  }
  function Ou(l, t) {
    try {
      var a = l.onUncaughtError;
      a(t.value, { componentStack: t.stack });
    } catch (e) {
      setTimeout(function() {
        throw e;
      });
    }
  }
  function Xo(l, t, a) {
    try {
      var e = l.onCaughtError;
      e(a.value, {
        componentStack: a.stack,
        errorBoundary: t.tag === 1 ? t.stateNode : null
      });
    } catch (n) {
      setTimeout(function() {
        throw n;
      });
    }
  }
  function Nc(l, t, a) {
    return a = ma(a), a.tag = 3, a.payload = { element: null }, a.callback = function() {
      Ou(l, t);
    }, a;
  }
  function Qo(l) {
    return l = ma(l), l.tag = 3, l;
  }
  function Zo(l, t, a, e) {
    var n = a.type.getDerivedStateFromError;
    if (typeof n == "function") {
      var u = e.value;
      l.payload = function() {
        return n(u);
      }, l.callback = function() {
        Xo(t, a, e);
      };
    }
    var i = a.stateNode;
    i !== null && typeof i.componentDidCatch == "function" && (l.callback = function() {
      Xo(t, a, e), typeof n != "function" && (Ea === null ? Ea = /* @__PURE__ */ new Set([this]) : Ea.add(this));
      var c = e.stack;
      this.componentDidCatch(e.value, {
        componentStack: c !== null ? c : ""
      });
    });
  }
  function mh(l, t, a, e, n) {
    if (a.flags |= 32768, e !== null && typeof e == "object" && typeof e.then == "function") {
      if (t = a.alternate, t !== null && ge(
        t,
        a,
        n,
        !0
      ), a = mt.current, a !== null) {
        switch (a.tag) {
          case 31:
          case 13:
            return _t === null ? Gu() : a.alternate === null && Ul === 0 && (Ul = 3), a.flags &= -257, a.flags |= 65536, a.lanes = n, e === vu ? a.flags |= 16384 : (t = a.updateQueue, t === null ? a.updateQueue = /* @__PURE__ */ new Set([e]) : t.add(e), Fc(l, e, n)), !1;
          case 22:
            return a.flags |= 65536, e === vu ? a.flags |= 16384 : (t = a.updateQueue, t === null ? (t = {
              transitions: null,
              markerInstances: null,
              retryQueue: /* @__PURE__ */ new Set([e])
            }, a.updateQueue = t) : (a = t.retryQueue, a === null ? t.retryQueue = /* @__PURE__ */ new Set([e]) : a.add(e)), Fc(l, e, n)), !1;
        }
        throw Error(o(435, a.tag));
      }
      return Fc(l, e, n), Gu(), !1;
    }
    if (P)
      return t = mt.current, t !== null ? ((t.flags & 65536) === 0 && (t.flags |= 256), t.flags |= 65536, t.lanes = n, e !== Ki && (l = Error(o(422), { cause: e }), cn(At(l, a)))) : (e !== Ki && (t = Error(o(423), {
        cause: e
      }), cn(
        At(t, a)
      )), l = l.current.alternate, l.flags |= 65536, n &= -n, l.lanes |= n, e = At(e, a), n = Nc(
        l.stateNode,
        e,
        n
      ), ac(l, n), Ul !== 4 && (Ul = 2)), !1;
    var u = Error(o(520), { cause: e });
    if (u = At(u, a), Nn === null ? Nn = [u] : Nn.push(u), Ul !== 4 && (Ul = 2), t === null) return !0;
    e = At(e, a), a = t;
    do {
      switch (a.tag) {
        case 3:
          return a.flags |= 65536, l = n & -n, a.lanes |= l, l = Nc(a.stateNode, e, l), ac(a, l), !1;
        case 1:
          if (t = a.type, u = a.stateNode, (a.flags & 128) === 0 && (typeof t.getDerivedStateFromError == "function" || u !== null && typeof u.componentDidCatch == "function" && (Ea === null || !Ea.has(u))))
            return a.flags |= 65536, n &= -n, a.lanes |= n, n = Qo(n), Zo(
              n,
              l,
              a,
              e
            ), ac(a, n), !1;
      }
      a = a.return;
    } while (a !== null);
    return !1;
  }
  var _c = Error(o(461)), Hl = !1;
  function Jl(l, t, a, e) {
    t.child = l === null ? ws(t, null, a, e) : Ka(
      t,
      l.child,
      a,
      e
    );
  }
  function Vo(l, t, a, e, n) {
    a = a.render;
    var u = t.ref;
    if ("ref" in e) {
      var i = {};
      for (var c in e)
        c !== "ref" && (i[c] = e[c]);
    } else i = e;
    return Xa(t), e = fc(
      l,
      t,
      a,
      i,
      u,
      n
    ), c = sc(), l !== null && !Hl ? (oc(l, t, n), Wt(l, t, n)) : (P && c && Zi(t), t.flags |= 1, Jl(l, t, e, n), t.child);
  }
  function Ko(l, t, a, e, n) {
    if (l === null) {
      var u = a.type;
      return typeof u == "function" && !Gi(u) && u.defaultProps === void 0 && a.compare === null ? (t.tag = 15, t.type = u, wo(
        l,
        t,
        u,
        e,
        n
      )) : (l = su(
        a.type,
        null,
        e,
        t,
        t.mode,
        n
      ), l.ref = t.ref, l.return = t, t.child = l);
    }
    if (u = l.child, !Hc(l, n)) {
      var i = u.memoizedProps;
      if (a = a.compare, a = a !== null ? a : en, a(i, e) && l.ref === t.ref)
        return Wt(l, t, n);
    }
    return t.flags |= 1, l = Zt(u, e), l.ref = t.ref, l.return = t, t.child = l;
  }
  function wo(l, t, a, e, n) {
    if (l !== null) {
      var u = l.memoizedProps;
      if (en(u, e) && l.ref === t.ref)
        if (Hl = !1, t.pendingProps = e = u, Hc(l, n))
          (l.flags & 131072) !== 0 && (Hl = !0);
        else
          return t.lanes = l.lanes, Wt(l, t, n);
    }
    return Oc(
      l,
      t,
      a,
      e,
      n
    );
  }
  function Jo(l, t, a, e) {
    var n = e.children, u = l !== null ? l.memoizedState : null;
    if (l === null && t.stateNode === null && (t.stateNode = {
      _visibility: 1,
      _pendingMarkers: null,
      _retryCache: null,
      _transitions: null
    }), e.mode === "hidden") {
      if ((t.flags & 128) !== 0) {
        if (u = u !== null ? u.baseLanes | a : a, l !== null) {
          for (e = t.child = l.child, n = 0; e !== null; )
            n = n | e.lanes | e.childLanes, e = e.sibling;
          e = n & ~u;
        } else e = 0, t.child = null;
        return ko(
          l,
          t,
          u,
          a,
          e
        );
      }
      if ((a & 536870912) !== 0)
        t.memoizedState = { baseLanes: 0, cachePool: null }, l !== null && hu(
          t,
          u !== null ? u.cachePool : null
        ), u !== null ? Ws(t, u) : nc(), $s(t);
      else
        return e = t.lanes = 536870912, ko(
          l,
          t,
          u !== null ? u.baseLanes | a : a,
          a,
          e
        );
    } else
      u !== null ? (hu(t, u.cachePool), Ws(t, u), pa(), t.memoizedState = null) : (l !== null && hu(t, null), nc(), pa());
    return Jl(l, t, n, a), t.child;
  }
  function bn(l, t) {
    return l !== null && l.tag === 22 || t.stateNode !== null || (t.stateNode = {
      _visibility: 1,
      _pendingMarkers: null,
      _retryCache: null,
      _transitions: null
    }), t.sibling;
  }
  function ko(l, t, a, e, n) {
    var u = Ii();
    return u = u === null ? null : { parent: Cl._currentValue, pool: u }, t.memoizedState = {
      baseLanes: a,
      cachePool: u
    }, l !== null && hu(t, null), nc(), $s(t), l !== null && ge(l, t, e, !0), t.childLanes = n, null;
  }
  function Uu(l, t) {
    return t = Mu(
      { mode: t.mode, children: t.children },
      l.mode
    ), t.ref = l.ref, l.child = t, t.return = l, t;
  }
  function Wo(l, t, a) {
    return Ka(t, l.child, null, a), l = Uu(t, t.pendingProps), l.flags |= 2, vt(t), t.memoizedState = null, l;
  }
  function vh(l, t, a) {
    var e = t.pendingProps, n = (t.flags & 128) !== 0;
    if (t.flags &= -129, l === null) {
      if (P) {
        if (e.mode === "hidden")
          return l = Uu(t, e), t.lanes = 536870912, bn(null, l);
        if (ic(t), (l = Sl) ? (l = cd(
          l,
          Nt
        ), l = l !== null && l.data === "&" ? l : null, l !== null && (t.memoizedState = {
          dehydrated: l,
          treeContext: sa !== null ? { id: Ht, overflow: Bt } : null,
          retryLane: 536870912,
          hydrationErrors: null
        }, a = Ms(l), a.return = t, t.child = a, Kl = t, Sl = null)) : l = null, l === null) throw ra(t);
        return t.lanes = 536870912, null;
      }
      return Uu(t, e);
    }
    var u = l.memoizedState;
    if (u !== null) {
      var i = u.dehydrated;
      if (ic(t), n)
        if (t.flags & 256)
          t.flags &= -257, t = Wo(
            l,
            t,
            a
          );
        else if (t.memoizedState !== null)
          t.child = l.child, t.flags |= 128, t = null;
        else throw Error(o(558));
      else if (Hl || ge(l, t, a, !1), n = (a & l.childLanes) !== 0, Hl || n) {
        if (e = bl, e !== null && (i = Yf(e, a), i !== 0 && i !== u.retryLane))
          throw u.retryLane = i, qa(l, i), ct(e, l, i), _c;
        Gu(), t = Wo(
          l,
          t,
          a
        );
      } else
        l = u.treeContext, Sl = Ot(i.nextSibling), Kl = t, P = !0, oa = null, Nt = !1, l !== null && js(t, l), t = Uu(t, e), t.flags |= 4096;
      return t;
    }
    return l = Zt(l.child, {
      mode: e.mode,
      children: e.children
    }), l.ref = t.ref, t.child = l, l.return = t, l;
  }
  function Du(l, t) {
    var a = t.ref;
    if (a === null)
      l !== null && l.ref !== null && (t.flags |= 4194816);
    else {
      if (typeof a != "function" && typeof a != "object")
        throw Error(o(284));
      (l === null || l.ref !== a) && (t.flags |= 4194816);
    }
  }
  function Oc(l, t, a, e, n) {
    return Xa(t), a = fc(
      l,
      t,
      a,
      e,
      void 0,
      n
    ), e = sc(), l !== null && !Hl ? (oc(l, t, n), Wt(l, t, n)) : (P && e && Zi(t), t.flags |= 1, Jl(l, t, a, n), t.child);
  }
  function $o(l, t, a, e, n, u) {
    return Xa(t), t.updateQueue = null, a = Is(
      t,
      e,
      a,
      n
    ), Fs(l), e = sc(), l !== null && !Hl ? (oc(l, t, u), Wt(l, t, u)) : (P && e && Zi(t), t.flags |= 1, Jl(l, t, a, u), t.child);
  }
  function Fo(l, t, a, e, n) {
    if (Xa(t), t.stateNode === null) {
      var u = me, i = a.contextType;
      typeof i == "object" && i !== null && (u = wl(i)), u = new a(e, u), t.memoizedState = u.state !== null && u.state !== void 0 ? u.state : null, u.updater = zc, t.stateNode = u, u._reactInternals = t, u = t.stateNode, u.props = e, u.state = t.memoizedState, u.refs = {}, lc(t), i = a.contextType, u.context = typeof i == "object" && i !== null ? wl(i) : me, u.state = t.memoizedState, i = a.getDerivedStateFromProps, typeof i == "function" && (Tc(
        t,
        a,
        i,
        e
      ), u.state = t.memoizedState), typeof a.getDerivedStateFromProps == "function" || typeof u.getSnapshotBeforeUpdate == "function" || typeof u.UNSAFE_componentWillMount != "function" && typeof u.componentWillMount != "function" || (i = u.state, typeof u.componentWillMount == "function" && u.componentWillMount(), typeof u.UNSAFE_componentWillMount == "function" && u.UNSAFE_componentWillMount(), i !== u.state && zc.enqueueReplaceState(u, u.state, null), mn(t, e, u, n), hn(), u.state = t.memoizedState), typeof u.componentDidMount == "function" && (t.flags |= 4194308), e = !0;
    } else if (l === null) {
      u = t.stateNode;
      var c = t.memoizedProps, s = Ja(a, c);
      u.props = s;
      var y = u.context, x = a.contextType;
      i = me, typeof x == "object" && x !== null && (i = wl(x));
      var N = a.getDerivedStateFromProps;
      x = typeof N == "function" || typeof u.getSnapshotBeforeUpdate == "function", c = t.pendingProps !== c, x || typeof u.UNSAFE_componentWillReceiveProps != "function" && typeof u.componentWillReceiveProps != "function" || (c || y !== i) && qo(
        t,
        u,
        e,
        i
      ), ha = !1;
      var p = t.memoizedState;
      u.state = p, mn(t, e, u, n), hn(), y = t.memoizedState, c || p !== y || ha ? (typeof N == "function" && (Tc(
        t,
        a,
        N,
        e
      ), y = t.memoizedState), (s = ha || Bo(
        t,
        a,
        s,
        e,
        p,
        y,
        i
      )) ? (x || typeof u.UNSAFE_componentWillMount != "function" && typeof u.componentWillMount != "function" || (typeof u.componentWillMount == "function" && u.componentWillMount(), typeof u.UNSAFE_componentWillMount == "function" && u.UNSAFE_componentWillMount()), typeof u.componentDidMount == "function" && (t.flags |= 4194308)) : (typeof u.componentDidMount == "function" && (t.flags |= 4194308), t.memoizedProps = e, t.memoizedState = y), u.props = e, u.state = y, u.context = i, e = s) : (typeof u.componentDidMount == "function" && (t.flags |= 4194308), e = !1);
    } else {
      u = t.stateNode, tc(l, t), i = t.memoizedProps, x = Ja(a, i), u.props = x, N = t.pendingProps, p = u.context, y = a.contextType, s = me, typeof y == "object" && y !== null && (s = wl(y)), c = a.getDerivedStateFromProps, (y = typeof c == "function" || typeof u.getSnapshotBeforeUpdate == "function") || typeof u.UNSAFE_componentWillReceiveProps != "function" && typeof u.componentWillReceiveProps != "function" || (i !== N || p !== s) && qo(
        t,
        u,
        e,
        s
      ), ha = !1, p = t.memoizedState, u.state = p, mn(t, e, u, n), hn();
      var b = t.memoizedState;
      i !== N || p !== b || ha || l !== null && l.dependencies !== null && ru(l.dependencies) ? (typeof c == "function" && (Tc(
        t,
        a,
        c,
        e
      ), b = t.memoizedState), (x = ha || Bo(
        t,
        a,
        x,
        e,
        p,
        b,
        s
      ) || l !== null && l.dependencies !== null && ru(l.dependencies)) ? (y || typeof u.UNSAFE_componentWillUpdate != "function" && typeof u.componentWillUpdate != "function" || (typeof u.componentWillUpdate == "function" && u.componentWillUpdate(e, b, s), typeof u.UNSAFE_componentWillUpdate == "function" && u.UNSAFE_componentWillUpdate(
        e,
        b,
        s
      )), typeof u.componentDidUpdate == "function" && (t.flags |= 4), typeof u.getSnapshotBeforeUpdate == "function" && (t.flags |= 1024)) : (typeof u.componentDidUpdate != "function" || i === l.memoizedProps && p === l.memoizedState || (t.flags |= 4), typeof u.getSnapshotBeforeUpdate != "function" || i === l.memoizedProps && p === l.memoizedState || (t.flags |= 1024), t.memoizedProps = e, t.memoizedState = b), u.props = e, u.state = b, u.context = s, e = x) : (typeof u.componentDidUpdate != "function" || i === l.memoizedProps && p === l.memoizedState || (t.flags |= 4), typeof u.getSnapshotBeforeUpdate != "function" || i === l.memoizedProps && p === l.memoizedState || (t.flags |= 1024), e = !1);
    }
    return u = e, Du(l, t), e = (t.flags & 128) !== 0, u || e ? (u = t.stateNode, a = e && typeof a.getDerivedStateFromError != "function" ? null : u.render(), t.flags |= 1, l !== null && e ? (t.child = Ka(
      t,
      l.child,
      null,
      n
    ), t.child = Ka(
      t,
      null,
      a,
      n
    )) : Jl(l, t, a, n), t.memoizedState = u.state, l = t.child) : l = Wt(
      l,
      t,
      n
    ), l;
  }
  function Io(l, t, a, e) {
    return La(), t.flags |= 256, Jl(l, t, a, e), t.child;
  }
  var Uc = {
    dehydrated: null,
    treeContext: null,
    retryLane: 0,
    hydrationErrors: null
  };
  function Dc(l) {
    return { baseLanes: l, cachePool: Gs() };
  }
  function Mc(l, t, a) {
    return l = l !== null ? l.childLanes & ~a : 0, t && (l |= pt), l;
  }
  function Po(l, t, a) {
    var e = t.pendingProps, n = !1, u = (t.flags & 128) !== 0, i;
    if ((i = u) || (i = l !== null && l.memoizedState === null ? !1 : (Ml.current & 2) !== 0), i && (n = !0, t.flags &= -129), i = (t.flags & 32) !== 0, t.flags &= -33, l === null) {
      if (P) {
        if (n ? ya(t) : pa(), (l = Sl) ? (l = cd(
          l,
          Nt
        ), l = l !== null && l.data !== "&" ? l : null, l !== null && (t.memoizedState = {
          dehydrated: l,
          treeContext: sa !== null ? { id: Ht, overflow: Bt } : null,
          retryLane: 536870912,
          hydrationErrors: null
        }, a = Ms(l), a.return = t, t.child = a, Kl = t, Sl = null)) : l = null, l === null) throw ra(t);
        return mf(l) ? t.lanes = 32 : t.lanes = 536870912, null;
      }
      var c = e.children;
      return e = e.fallback, n ? (pa(), n = t.mode, c = Mu(
        { mode: "hidden", children: c },
        n
      ), e = Ya(
        e,
        n,
        a,
        null
      ), c.return = t, e.return = t, c.sibling = e, t.child = c, e = t.child, e.memoizedState = Dc(a), e.childLanes = Mc(
        l,
        i,
        a
      ), t.memoizedState = Uc, bn(null, e)) : (ya(t), Rc(t, c));
    }
    var s = l.memoizedState;
    if (s !== null && (c = s.dehydrated, c !== null)) {
      if (u)
        t.flags & 256 ? (ya(t), t.flags &= -257, t = Cc(
          l,
          t,
          a
        )) : t.memoizedState !== null ? (pa(), t.child = l.child, t.flags |= 128, t = null) : (pa(), c = e.fallback, n = t.mode, e = Mu(
          { mode: "visible", children: e.children },
          n
        ), c = Ya(
          c,
          n,
          a,
          null
        ), c.flags |= 2, e.return = t, c.return = t, e.sibling = c, t.child = e, Ka(
          t,
          l.child,
          null,
          a
        ), e = t.child, e.memoizedState = Dc(a), e.childLanes = Mc(
          l,
          i,
          a
        ), t.memoizedState = Uc, t = bn(null, e));
      else if (ya(t), mf(c)) {
        if (i = c.nextSibling && c.nextSibling.dataset, i) var y = i.dgst;
        i = y, e = Error(o(419)), e.stack = "", e.digest = i, cn({ value: e, source: null, stack: null }), t = Cc(
          l,
          t,
          a
        );
      } else if (Hl || ge(l, t, a, !1), i = (a & l.childLanes) !== 0, Hl || i) {
        if (i = bl, i !== null && (e = Yf(i, a), e !== 0 && e !== s.retryLane))
          throw s.retryLane = e, qa(l, e), ct(i, l, e), _c;
        hf(c) || Gu(), t = Cc(
          l,
          t,
          a
        );
      } else
        hf(c) ? (t.flags |= 192, t.child = l.child, t = null) : (l = s.treeContext, Sl = Ot(
          c.nextSibling
        ), Kl = t, P = !0, oa = null, Nt = !1, l !== null && js(t, l), t = Rc(
          t,
          e.children
        ), t.flags |= 4096);
      return t;
    }
    return n ? (pa(), c = e.fallback, n = t.mode, s = l.child, y = s.sibling, e = Zt(s, {
      mode: "hidden",
      children: e.children
    }), e.subtreeFlags = s.subtreeFlags & 65011712, y !== null ? c = Zt(
      y,
      c
    ) : (c = Ya(
      c,
      n,
      a,
      null
    ), c.flags |= 2), c.return = t, e.return = t, e.sibling = c, t.child = e, bn(null, e), e = t.child, c = l.child.memoizedState, c === null ? c = Dc(a) : (n = c.cachePool, n !== null ? (s = Cl._currentValue, n = n.parent !== s ? { parent: s, pool: s } : n) : n = Gs(), c = {
      baseLanes: c.baseLanes | a,
      cachePool: n
    }), e.memoizedState = c, e.childLanes = Mc(
      l,
      i,
      a
    ), t.memoizedState = Uc, bn(l.child, e)) : (ya(t), a = l.child, l = a.sibling, a = Zt(a, {
      mode: "visible",
      children: e.children
    }), a.return = t, a.sibling = null, l !== null && (i = t.deletions, i === null ? (t.deletions = [l], t.flags |= 16) : i.push(l)), t.child = a, t.memoizedState = null, a);
  }
  function Rc(l, t) {
    return t = Mu(
      { mode: "visible", children: t },
      l.mode
    ), t.return = l, l.child = t;
  }
  function Mu(l, t) {
    return l = ht(22, l, null, t), l.lanes = 0, l;
  }
  function Cc(l, t, a) {
    return Ka(t, l.child, null, a), l = Rc(
      t,
      t.pendingProps.children
    ), l.flags |= 2, t.memoizedState = null, l;
  }
  function lr(l, t, a) {
    l.lanes |= t;
    var e = l.alternate;
    e !== null && (e.lanes |= t), ki(l.return, t, a);
  }
  function jc(l, t, a, e, n, u) {
    var i = l.memoizedState;
    i === null ? l.memoizedState = {
      isBackwards: t,
      rendering: null,
      renderingStartTime: 0,
      last: e,
      tail: a,
      tailMode: n,
      treeForkCount: u
    } : (i.isBackwards = t, i.rendering = null, i.renderingStartTime = 0, i.last = e, i.tail = a, i.tailMode = n, i.treeForkCount = u);
  }
  function tr(l, t, a) {
    var e = t.pendingProps, n = e.revealOrder, u = e.tail;
    e = e.children;
    var i = Ml.current, c = (i & 2) !== 0;
    if (c ? (i = i & 1 | 2, t.flags |= 128) : i &= 1, O(Ml, i), Jl(l, t, e, a), e = P ? un : 0, !c && l !== null && (l.flags & 128) !== 0)
      l: for (l = t.child; l !== null; ) {
        if (l.tag === 13)
          l.memoizedState !== null && lr(l, a, t);
        else if (l.tag === 19)
          lr(l, a, t);
        else if (l.child !== null) {
          l.child.return = l, l = l.child;
          continue;
        }
        if (l === t) break l;
        for (; l.sibling === null; ) {
          if (l.return === null || l.return === t)
            break l;
          l = l.return;
        }
        l.sibling.return = l.return, l = l.sibling;
      }
    switch (n) {
      case "forwards":
        for (a = t.child, n = null; a !== null; )
          l = a.alternate, l !== null && bu(l) === null && (n = a), a = a.sibling;
        a = n, a === null ? (n = t.child, t.child = null) : (n = a.sibling, a.sibling = null), jc(
          t,
          !1,
          n,
          a,
          u,
          e
        );
        break;
      case "backwards":
      case "unstable_legacy-backwards":
        for (a = null, n = t.child, t.child = null; n !== null; ) {
          if (l = n.alternate, l !== null && bu(l) === null) {
            t.child = n;
            break;
          }
          l = n.sibling, n.sibling = a, a = n, n = l;
        }
        jc(
          t,
          !0,
          a,
          null,
          u,
          e
        );
        break;
      case "together":
        jc(
          t,
          !1,
          null,
          null,
          void 0,
          e
        );
        break;
      default:
        t.memoizedState = null;
    }
    return t.child;
  }
  function Wt(l, t, a) {
    if (l !== null && (t.dependencies = l.dependencies), Sa |= t.lanes, (a & t.childLanes) === 0)
      if (l !== null) {
        if (ge(
          l,
          t,
          a,
          !1
        ), (a & t.childLanes) === 0)
          return null;
      } else return null;
    if (l !== null && t.child !== l.child)
      throw Error(o(153));
    if (t.child !== null) {
      for (l = t.child, a = Zt(l, l.pendingProps), t.child = a, a.return = t; l.sibling !== null; )
        l = l.sibling, a = a.sibling = Zt(l, l.pendingProps), a.return = t;
      a.sibling = null;
    }
    return t.child;
  }
  function Hc(l, t) {
    return (l.lanes & t) !== 0 ? !0 : (l = l.dependencies, !!(l !== null && ru(l)));
  }
  function yh(l, t, a) {
    switch (t.tag) {
      case 3:
        xl(t, t.stateNode.containerInfo), da(t, Cl, l.memoizedState.cache), La();
        break;
      case 27:
      case 5:
        ua(t);
        break;
      case 4:
        xl(t, t.stateNode.containerInfo);
        break;
      case 10:
        da(
          t,
          t.type,
          t.memoizedProps.value
        );
        break;
      case 31:
        if (t.memoizedState !== null)
          return t.flags |= 128, ic(t), null;
        break;
      case 13:
        var e = t.memoizedState;
        if (e !== null)
          return e.dehydrated !== null ? (ya(t), t.flags |= 128, null) : (a & t.child.childLanes) !== 0 ? Po(l, t, a) : (ya(t), l = Wt(
            l,
            t,
            a
          ), l !== null ? l.sibling : null);
        ya(t);
        break;
      case 19:
        var n = (l.flags & 128) !== 0;
        if (e = (a & t.childLanes) !== 0, e || (ge(
          l,
          t,
          a,
          !1
        ), e = (a & t.childLanes) !== 0), n) {
          if (e)
            return tr(
              l,
              t,
              a
            );
          t.flags |= 128;
        }
        if (n = t.memoizedState, n !== null && (n.rendering = null, n.tail = null, n.lastEffect = null), O(Ml, Ml.current), e) break;
        return null;
      case 22:
        return t.lanes = 0, Jo(
          l,
          t,
          a,
          t.pendingProps
        );
      case 24:
        da(t, Cl, l.memoizedState.cache);
    }
    return Wt(l, t, a);
  }
  function ar(l, t, a) {
    if (l !== null)
      if (l.memoizedProps !== t.pendingProps)
        Hl = !0;
      else {
        if (!Hc(l, a) && (t.flags & 128) === 0)
          return Hl = !1, yh(
            l,
            t,
            a
          );
        Hl = (l.flags & 131072) !== 0;
      }
    else
      Hl = !1, P && (t.flags & 1048576) !== 0 && Cs(t, un, t.index);
    switch (t.lanes = 0, t.tag) {
      case 16:
        l: {
          var e = t.pendingProps;
          if (l = Za(t.elementType), t.type = l, typeof l == "function")
            Gi(l) ? (e = Ja(l, e), t.tag = 1, t = Fo(
              null,
              t,
              l,
              e,
              a
            )) : (t.tag = 0, t = Oc(
              null,
              t,
              l,
              e,
              a
            ));
          else {
            if (l != null) {
              var n = l.$$typeof;
              if (n === Ql) {
                t.tag = 11, t = Vo(
                  null,
                  t,
                  l,
                  e,
                  a
                );
                break l;
              } else if (n === L) {
                t.tag = 14, t = Ko(
                  null,
                  t,
                  l,
                  e,
                  a
                );
                break l;
              }
            }
            throw t = st(l) || l, Error(o(306, t, ""));
          }
        }
        return t;
      case 0:
        return Oc(
          l,
          t,
          t.type,
          t.pendingProps,
          a
        );
      case 1:
        return e = t.type, n = Ja(
          e,
          t.pendingProps
        ), Fo(
          l,
          t,
          e,
          n,
          a
        );
      case 3:
        l: {
          if (xl(
            t,
            t.stateNode.containerInfo
          ), l === null) throw Error(o(387));
          e = t.pendingProps;
          var u = t.memoizedState;
          n = u.element, tc(l, t), mn(t, e, null, a);
          var i = t.memoizedState;
          if (e = i.cache, da(t, Cl, e), e !== u.cache && Wi(
            t,
            [Cl],
            a,
            !0
          ), hn(), e = i.element, u.isDehydrated)
            if (u = {
              element: e,
              isDehydrated: !1,
              cache: i.cache
            }, t.updateQueue.baseState = u, t.memoizedState = u, t.flags & 256) {
              t = Io(
                l,
                t,
                e,
                a
              );
              break l;
            } else if (e !== n) {
              n = At(
                Error(o(424)),
                t
              ), cn(n), t = Io(
                l,
                t,
                e,
                a
              );
              break l;
            } else
              for (l = t.stateNode.containerInfo, l.nodeType === 9 ? l = l.body : l = l.nodeName === "HTML" ? l.ownerDocument.body : l, Sl = Ot(l.firstChild), Kl = t, P = !0, oa = null, Nt = !0, a = ws(
                t,
                null,
                e,
                a
              ), t.child = a; a; )
                a.flags = a.flags & -3 | 4096, a = a.sibling;
          else {
            if (La(), e === n) {
              t = Wt(
                l,
                t,
                a
              );
              break l;
            }
            Jl(l, t, e, a);
          }
          t = t.child;
        }
        return t;
      case 26:
        return Du(l, t), l === null ? (a = hd(
          t.type,
          null,
          t.pendingProps,
          null
        )) ? t.memoizedState = a : P || (a = t.type, l = t.pendingProps, e = Ju(
          k.current
        ).createElement(a), e[Vl] = t, e[tt] = l, kl(e, a, l), Gl(e), t.stateNode = e) : t.memoizedState = hd(
          t.type,
          l.memoizedProps,
          t.pendingProps,
          l.memoizedState
        ), null;
      case 27:
        return ua(t), l === null && P && (e = t.stateNode = od(
          t.type,
          t.pendingProps,
          k.current
        ), Kl = t, Nt = !0, n = Sl, za(t.type) ? (vf = n, Sl = Ot(e.firstChild)) : Sl = n), Jl(
          l,
          t,
          t.pendingProps.children,
          a
        ), Du(l, t), l === null && (t.flags |= 4194304), t.child;
      case 5:
        return l === null && P && ((n = e = Sl) && (e = wh(
          e,
          t.type,
          t.pendingProps,
          Nt
        ), e !== null ? (t.stateNode = e, Kl = t, Sl = Ot(e.firstChild), Nt = !1, n = !0) : n = !1), n || ra(t)), ua(t), n = t.type, u = t.pendingProps, i = l !== null ? l.memoizedProps : null, e = u.children, of(n, u) ? e = null : i !== null && of(n, i) && (t.flags |= 32), t.memoizedState !== null && (n = fc(
          l,
          t,
          ch,
          null,
          null,
          a
        ), jn._currentValue = n), Du(l, t), Jl(l, t, e, a), t.child;
      case 6:
        return l === null && P && ((l = a = Sl) && (a = Jh(
          a,
          t.pendingProps,
          Nt
        ), a !== null ? (t.stateNode = a, Kl = t, Sl = null, l = !0) : l = !1), l || ra(t)), null;
      case 13:
        return Po(l, t, a);
      case 4:
        return xl(
          t,
          t.stateNode.containerInfo
        ), e = t.pendingProps, l === null ? t.child = Ka(
          t,
          null,
          e,
          a
        ) : Jl(l, t, e, a), t.child;
      case 11:
        return Vo(
          l,
          t,
          t.type,
          t.pendingProps,
          a
        );
      case 7:
        return Jl(
          l,
          t,
          t.pendingProps,
          a
        ), t.child;
      case 8:
        return Jl(
          l,
          t,
          t.pendingProps.children,
          a
        ), t.child;
      case 12:
        return Jl(
          l,
          t,
          t.pendingProps.children,
          a
        ), t.child;
      case 10:
        return e = t.pendingProps, da(t, t.type, e.value), Jl(l, t, e.children, a), t.child;
      case 9:
        return n = t.type._context, e = t.pendingProps.children, Xa(t), n = wl(n), e = e(n), t.flags |= 1, Jl(l, t, e, a), t.child;
      case 14:
        return Ko(
          l,
          t,
          t.type,
          t.pendingProps,
          a
        );
      case 15:
        return wo(
          l,
          t,
          t.type,
          t.pendingProps,
          a
        );
      case 19:
        return tr(l, t, a);
      case 31:
        return vh(l, t, a);
      case 22:
        return Jo(
          l,
          t,
          a,
          t.pendingProps
        );
      case 24:
        return Xa(t), e = wl(Cl), l === null ? (n = Ii(), n === null && (n = bl, u = $i(), n.pooledCache = u, u.refCount++, u !== null && (n.pooledCacheLanes |= a), n = u), t.memoizedState = { parent: e, cache: n }, lc(t), da(t, Cl, n)) : ((l.lanes & a) !== 0 && (tc(l, t), mn(t, null, null, a), hn()), n = l.memoizedState, u = t.memoizedState, n.parent !== e ? (n = { parent: e, cache: e }, t.memoizedState = n, t.lanes === 0 && (t.memoizedState = t.updateQueue.baseState = n), da(t, Cl, e)) : (e = u.cache, da(t, Cl, e), e !== n.cache && Wi(
          t,
          [Cl],
          a,
          !0
        ))), Jl(
          l,
          t,
          t.pendingProps.children,
          a
        ), t.child;
      case 29:
        throw t.pendingProps;
    }
    throw Error(o(156, t.tag));
  }
  function $t(l) {
    l.flags |= 4;
  }
  function Bc(l, t, a, e, n) {
    if ((t = (l.mode & 32) !== 0) && (t = !1), t) {
      if (l.flags |= 16777216, (n & 335544128) === n)
        if (l.stateNode.complete) l.flags |= 8192;
        else if (Ur()) l.flags |= 8192;
        else
          throw Va = vu, Pi;
    } else l.flags &= -16777217;
  }
  function er(l, t) {
    if (t.type !== "stylesheet" || (t.state.loading & 4) !== 0)
      l.flags &= -16777217;
    else if (l.flags |= 16777216, !gd(t))
      if (Ur()) l.flags |= 8192;
      else
        throw Va = vu, Pi;
  }
  function Ru(l, t) {
    t !== null && (l.flags |= 4), l.flags & 16384 && (t = l.tag !== 22 ? Hf() : 536870912, l.lanes |= t, De |= t);
  }
  function Sn(l, t) {
    if (!P)
      switch (l.tailMode) {
        case "hidden":
          t = l.tail;
          for (var a = null; t !== null; )
            t.alternate !== null && (a = t), t = t.sibling;
          a === null ? l.tail = null : a.sibling = null;
          break;
        case "collapsed":
          a = l.tail;
          for (var e = null; a !== null; )
            a.alternate !== null && (e = a), a = a.sibling;
          e === null ? t || l.tail === null ? l.tail = null : l.tail.sibling = null : e.sibling = null;
      }
  }
  function El(l) {
    var t = l.alternate !== null && l.alternate.child === l.child, a = 0, e = 0;
    if (t)
      for (var n = l.child; n !== null; )
        a |= n.lanes | n.childLanes, e |= n.subtreeFlags & 65011712, e |= n.flags & 65011712, n.return = l, n = n.sibling;
    else
      for (n = l.child; n !== null; )
        a |= n.lanes | n.childLanes, e |= n.subtreeFlags, e |= n.flags, n.return = l, n = n.sibling;
    return l.subtreeFlags |= e, l.childLanes = a, t;
  }
  function ph(l, t, a) {
    var e = t.pendingProps;
    switch (Vi(t), t.tag) {
      case 16:
      case 15:
      case 0:
      case 11:
      case 7:
      case 8:
      case 12:
      case 9:
      case 14:
        return El(t), null;
      case 1:
        return El(t), null;
      case 3:
        return a = t.stateNode, e = null, l !== null && (e = l.memoizedState.cache), t.memoizedState.cache !== e && (t.flags |= 2048), wt(Cl), ml(), a.pendingContext && (a.context = a.pendingContext, a.pendingContext = null), (l === null || l.child === null) && (pe(t) ? $t(t) : l === null || l.memoizedState.isDehydrated && (t.flags & 256) === 0 || (t.flags |= 1024, wi())), El(t), null;
      case 26:
        var n = t.type, u = t.memoizedState;
        return l === null ? ($t(t), u !== null ? (El(t), er(t, u)) : (El(t), Bc(
          t,
          n,
          null,
          e,
          a
        ))) : u ? u !== l.memoizedState ? ($t(t), El(t), er(t, u)) : (El(t), t.flags &= -16777217) : (l = l.memoizedProps, l !== e && $t(t), El(t), Bc(
          t,
          n,
          l,
          e,
          a
        )), null;
      case 27:
        if (Fa(t), a = k.current, n = t.type, l !== null && t.stateNode != null)
          l.memoizedProps !== e && $t(t);
        else {
          if (!e) {
            if (t.stateNode === null)
              throw Error(o(166));
            return El(t), null;
          }
          l = D.current, pe(t) ? Hs(t) : (l = od(n, e, a), t.stateNode = l, $t(t));
        }
        return El(t), null;
      case 5:
        if (Fa(t), n = t.type, l !== null && t.stateNode != null)
          l.memoizedProps !== e && $t(t);
        else {
          if (!e) {
            if (t.stateNode === null)
              throw Error(o(166));
            return El(t), null;
          }
          if (u = D.current, pe(t))
            Hs(t);
          else {
            var i = Ju(
              k.current
            );
            switch (u) {
              case 1:
                u = i.createElementNS(
                  "http://www.w3.org/2000/svg",
                  n
                );
                break;
              case 2:
                u = i.createElementNS(
                  "http://www.w3.org/1998/Math/MathML",
                  n
                );
                break;
              default:
                switch (n) {
                  case "svg":
                    u = i.createElementNS(
                      "http://www.w3.org/2000/svg",
                      n
                    );
                    break;
                  case "math":
                    u = i.createElementNS(
                      "http://www.w3.org/1998/Math/MathML",
                      n
                    );
                    break;
                  case "script":
                    u = i.createElement("div"), u.innerHTML = "<script><\/script>", u = u.removeChild(
                      u.firstChild
                    );
                    break;
                  case "select":
                    u = typeof e.is == "string" ? i.createElement("select", {
                      is: e.is
                    }) : i.createElement("select"), e.multiple ? u.multiple = !0 : e.size && (u.size = e.size);
                    break;
                  default:
                    u = typeof e.is == "string" ? i.createElement(n, { is: e.is }) : i.createElement(n);
                }
            }
            u[Vl] = t, u[tt] = e;
            l: for (i = t.child; i !== null; ) {
              if (i.tag === 5 || i.tag === 6)
                u.appendChild(i.stateNode);
              else if (i.tag !== 4 && i.tag !== 27 && i.child !== null) {
                i.child.return = i, i = i.child;
                continue;
              }
              if (i === t) break l;
              for (; i.sibling === null; ) {
                if (i.return === null || i.return === t)
                  break l;
                i = i.return;
              }
              i.sibling.return = i.return, i = i.sibling;
            }
            t.stateNode = u;
            l: switch (kl(u, n, e), n) {
              case "button":
              case "input":
              case "select":
              case "textarea":
                e = !!e.autoFocus;
                break l;
              case "img":
                e = !0;
                break l;
              default:
                e = !1;
            }
            e && $t(t);
          }
        }
        return El(t), Bc(
          t,
          t.type,
          l === null ? null : l.memoizedProps,
          t.pendingProps,
          a
        ), null;
      case 6:
        if (l && t.stateNode != null)
          l.memoizedProps !== e && $t(t);
        else {
          if (typeof e != "string" && t.stateNode === null)
            throw Error(o(166));
          if (l = k.current, pe(t)) {
            if (l = t.stateNode, a = t.memoizedProps, e = null, n = Kl, n !== null)
              switch (n.tag) {
                case 27:
                case 5:
                  e = n.memoizedProps;
              }
            l[Vl] = t, l = !!(l.nodeValue === a || e !== null && e.suppressHydrationWarning === !0 || Pr(l.nodeValue, a)), l || ra(t, !0);
          } else
            l = Ju(l).createTextNode(
              e
            ), l[Vl] = t, t.stateNode = l;
        }
        return El(t), null;
      case 31:
        if (a = t.memoizedState, l === null || l.memoizedState !== null) {
          if (e = pe(t), a !== null) {
            if (l === null) {
              if (!e) throw Error(o(318));
              if (l = t.memoizedState, l = l !== null ? l.dehydrated : null, !l) throw Error(o(557));
              l[Vl] = t;
            } else
              La(), (t.flags & 128) === 0 && (t.memoizedState = null), t.flags |= 4;
            El(t), l = !1;
          } else
            a = wi(), l !== null && l.memoizedState !== null && (l.memoizedState.hydrationErrors = a), l = !0;
          if (!l)
            return t.flags & 256 ? (vt(t), t) : (vt(t), null);
          if ((t.flags & 128) !== 0)
            throw Error(o(558));
        }
        return El(t), null;
      case 13:
        if (e = t.memoizedState, l === null || l.memoizedState !== null && l.memoizedState.dehydrated !== null) {
          if (n = pe(t), e !== null && e.dehydrated !== null) {
            if (l === null) {
              if (!n) throw Error(o(318));
              if (n = t.memoizedState, n = n !== null ? n.dehydrated : null, !n) throw Error(o(317));
              n[Vl] = t;
            } else
              La(), (t.flags & 128) === 0 && (t.memoizedState = null), t.flags |= 4;
            El(t), n = !1;
          } else
            n = wi(), l !== null && l.memoizedState !== null && (l.memoizedState.hydrationErrors = n), n = !0;
          if (!n)
            return t.flags & 256 ? (vt(t), t) : (vt(t), null);
        }
        return vt(t), (t.flags & 128) !== 0 ? (t.lanes = a, t) : (a = e !== null, l = l !== null && l.memoizedState !== null, a && (e = t.child, n = null, e.alternate !== null && e.alternate.memoizedState !== null && e.alternate.memoizedState.cachePool !== null && (n = e.alternate.memoizedState.cachePool.pool), u = null, e.memoizedState !== null && e.memoizedState.cachePool !== null && (u = e.memoizedState.cachePool.pool), u !== n && (e.flags |= 2048)), a !== l && a && (t.child.flags |= 8192), Ru(t, t.updateQueue), El(t), null);
      case 4:
        return ml(), l === null && nf(t.stateNode.containerInfo), El(t), null;
      case 10:
        return wt(t.type), El(t), null;
      case 19:
        if (z(Ml), e = t.memoizedState, e === null) return El(t), null;
        if (n = (t.flags & 128) !== 0, u = e.rendering, u === null)
          if (n) Sn(e, !1);
          else {
            if (Ul !== 0 || l !== null && (l.flags & 128) !== 0)
              for (l = t.child; l !== null; ) {
                if (u = bu(l), u !== null) {
                  for (t.flags |= 128, Sn(e, !1), l = u.updateQueue, t.updateQueue = l, Ru(t, l), t.subtreeFlags = 0, l = a, a = t.child; a !== null; )
                    Ds(a, l), a = a.sibling;
                  return O(
                    Ml,
                    Ml.current & 1 | 2
                  ), P && Vt(t, e.treeForkCount), t.child;
                }
                l = l.sibling;
              }
            e.tail !== null && Zl() > qu && (t.flags |= 128, n = !0, Sn(e, !1), t.lanes = 4194304);
          }
        else {
          if (!n)
            if (l = bu(u), l !== null) {
              if (t.flags |= 128, n = !0, l = l.updateQueue, t.updateQueue = l, Ru(t, l), Sn(e, !0), e.tail === null && e.tailMode === "hidden" && !u.alternate && !P)
                return El(t), null;
            } else
              2 * Zl() - e.renderingStartTime > qu && a !== 536870912 && (t.flags |= 128, n = !0, Sn(e, !1), t.lanes = 4194304);
          e.isBackwards ? (u.sibling = t.child, t.child = u) : (l = e.last, l !== null ? l.sibling = u : t.child = u, e.last = u);
        }
        return e.tail !== null ? (l = e.tail, e.rendering = l, e.tail = l.sibling, e.renderingStartTime = Zl(), l.sibling = null, a = Ml.current, O(
          Ml,
          n ? a & 1 | 2 : a & 1
        ), P && Vt(t, e.treeForkCount), l) : (El(t), null);
      case 22:
      case 23:
        return vt(t), uc(), e = t.memoizedState !== null, l !== null ? l.memoizedState !== null !== e && (t.flags |= 8192) : e && (t.flags |= 8192), e ? (a & 536870912) !== 0 && (t.flags & 128) === 0 && (El(t), t.subtreeFlags & 6 && (t.flags |= 8192)) : El(t), a = t.updateQueue, a !== null && Ru(t, a.retryQueue), a = null, l !== null && l.memoizedState !== null && l.memoizedState.cachePool !== null && (a = l.memoizedState.cachePool.pool), e = null, t.memoizedState !== null && t.memoizedState.cachePool !== null && (e = t.memoizedState.cachePool.pool), e !== a && (t.flags |= 2048), l !== null && z(Qa), null;
      case 24:
        return a = null, l !== null && (a = l.memoizedState.cache), t.memoizedState.cache !== a && (t.flags |= 2048), wt(Cl), El(t), null;
      case 25:
        return null;
      case 30:
        return null;
    }
    throw Error(o(156, t.tag));
  }
  function gh(l, t) {
    switch (Vi(t), t.tag) {
      case 1:
        return l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 3:
        return wt(Cl), ml(), l = t.flags, (l & 65536) !== 0 && (l & 128) === 0 ? (t.flags = l & -65537 | 128, t) : null;
      case 26:
      case 27:
      case 5:
        return Fa(t), null;
      case 31:
        if (t.memoizedState !== null) {
          if (vt(t), t.alternate === null)
            throw Error(o(340));
          La();
        }
        return l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 13:
        if (vt(t), l = t.memoizedState, l !== null && l.dehydrated !== null) {
          if (t.alternate === null)
            throw Error(o(340));
          La();
        }
        return l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 19:
        return z(Ml), null;
      case 4:
        return ml(), null;
      case 10:
        return wt(t.type), null;
      case 22:
      case 23:
        return vt(t), uc(), l !== null && z(Qa), l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 24:
        return wt(Cl), null;
      case 25:
        return null;
      default:
        return null;
    }
  }
  function nr(l, t) {
    switch (Vi(t), t.tag) {
      case 3:
        wt(Cl), ml();
        break;
      case 26:
      case 27:
      case 5:
        Fa(t);
        break;
      case 4:
        ml();
        break;
      case 31:
        t.memoizedState !== null && vt(t);
        break;
      case 13:
        vt(t);
        break;
      case 19:
        z(Ml);
        break;
      case 10:
        wt(t.type);
        break;
      case 22:
      case 23:
        vt(t), uc(), l !== null && z(Qa);
        break;
      case 24:
        wt(Cl);
    }
  }
  function En(l, t) {
    try {
      var a = t.updateQueue, e = a !== null ? a.lastEffect : null;
      if (e !== null) {
        var n = e.next;
        a = n;
        do {
          if ((a.tag & l) === l) {
            e = void 0;
            var u = a.create, i = a.inst;
            e = u(), i.destroy = e;
          }
          a = a.next;
        } while (a !== n);
      }
    } catch (c) {
      rl(t, t.return, c);
    }
  }
  function ga(l, t, a) {
    try {
      var e = t.updateQueue, n = e !== null ? e.lastEffect : null;
      if (n !== null) {
        var u = n.next;
        e = u;
        do {
          if ((e.tag & l) === l) {
            var i = e.inst, c = i.destroy;
            if (c !== void 0) {
              i.destroy = void 0, n = t;
              var s = a, y = c;
              try {
                y();
              } catch (x) {
                rl(
                  n,
                  s,
                  x
                );
              }
            }
          }
          e = e.next;
        } while (e !== u);
      }
    } catch (x) {
      rl(t, t.return, x);
    }
  }
  function ur(l) {
    var t = l.updateQueue;
    if (t !== null) {
      var a = l.stateNode;
      try {
        ks(t, a);
      } catch (e) {
        rl(l, l.return, e);
      }
    }
  }
  function ir(l, t, a) {
    a.props = Ja(
      l.type,
      l.memoizedProps
    ), a.state = l.memoizedState;
    try {
      a.componentWillUnmount();
    } catch (e) {
      rl(l, t, e);
    }
  }
  function xn(l, t) {
    try {
      var a = l.ref;
      if (a !== null) {
        switch (l.tag) {
          case 26:
          case 27:
          case 5:
            var e = l.stateNode;
            break;
          case 30:
            e = l.stateNode;
            break;
          default:
            e = l.stateNode;
        }
        typeof a == "function" ? l.refCleanup = a(e) : a.current = e;
      }
    } catch (n) {
      rl(l, t, n);
    }
  }
  function qt(l, t) {
    var a = l.ref, e = l.refCleanup;
    if (a !== null)
      if (typeof e == "function")
        try {
          e();
        } catch (n) {
          rl(l, t, n);
        } finally {
          l.refCleanup = null, l = l.alternate, l != null && (l.refCleanup = null);
        }
      else if (typeof a == "function")
        try {
          a(null);
        } catch (n) {
          rl(l, t, n);
        }
      else a.current = null;
  }
  function cr(l) {
    var t = l.type, a = l.memoizedProps, e = l.stateNode;
    try {
      l: switch (t) {
        case "button":
        case "input":
        case "select":
        case "textarea":
          a.autoFocus && e.focus();
          break l;
        case "img":
          a.src ? e.src = a.src : a.srcSet && (e.srcset = a.srcSet);
      }
    } catch (n) {
      rl(l, l.return, n);
    }
  }
  function qc(l, t, a) {
    try {
      var e = l.stateNode;
      Gh(e, l.type, a, t), e[tt] = t;
    } catch (n) {
      rl(l, l.return, n);
    }
  }
  function fr(l) {
    return l.tag === 5 || l.tag === 3 || l.tag === 26 || l.tag === 27 && za(l.type) || l.tag === 4;
  }
  function Yc(l) {
    l: for (; ; ) {
      for (; l.sibling === null; ) {
        if (l.return === null || fr(l.return)) return null;
        l = l.return;
      }
      for (l.sibling.return = l.return, l = l.sibling; l.tag !== 5 && l.tag !== 6 && l.tag !== 18; ) {
        if (l.tag === 27 && za(l.type) || l.flags & 2 || l.child === null || l.tag === 4) continue l;
        l.child.return = l, l = l.child;
      }
      if (!(l.flags & 2)) return l.stateNode;
    }
  }
  function Lc(l, t, a) {
    var e = l.tag;
    if (e === 5 || e === 6)
      l = l.stateNode, t ? (a.nodeType === 9 ? a.body : a.nodeName === "HTML" ? a.ownerDocument.body : a).insertBefore(l, t) : (t = a.nodeType === 9 ? a.body : a.nodeName === "HTML" ? a.ownerDocument.body : a, t.appendChild(l), a = a._reactRootContainer, a != null || t.onclick !== null || (t.onclick = Xt));
    else if (e !== 4 && (e === 27 && za(l.type) && (a = l.stateNode, t = null), l = l.child, l !== null))
      for (Lc(l, t, a), l = l.sibling; l !== null; )
        Lc(l, t, a), l = l.sibling;
  }
  function Cu(l, t, a) {
    var e = l.tag;
    if (e === 5 || e === 6)
      l = l.stateNode, t ? a.insertBefore(l, t) : a.appendChild(l);
    else if (e !== 4 && (e === 27 && za(l.type) && (a = l.stateNode), l = l.child, l !== null))
      for (Cu(l, t, a), l = l.sibling; l !== null; )
        Cu(l, t, a), l = l.sibling;
  }
  function sr(l) {
    var t = l.stateNode, a = l.memoizedProps;
    try {
      for (var e = l.type, n = t.attributes; n.length; )
        t.removeAttributeNode(n[0]);
      kl(t, e, a), t[Vl] = l, t[tt] = a;
    } catch (u) {
      rl(l, l.return, u);
    }
  }
  var Ft = !1, Bl = !1, Gc = !1, or = typeof WeakSet == "function" ? WeakSet : Set, Xl = null;
  function bh(l, t) {
    if (l = l.containerInfo, ff = li, l = Es(l), Ci(l)) {
      if ("selectionStart" in l)
        var a = {
          start: l.selectionStart,
          end: l.selectionEnd
        };
      else
        l: {
          a = (a = l.ownerDocument) && a.defaultView || window;
          var e = a.getSelection && a.getSelection();
          if (e && e.rangeCount !== 0) {
            a = e.anchorNode;
            var n = e.anchorOffset, u = e.focusNode;
            e = e.focusOffset;
            try {
              a.nodeType, u.nodeType;
            } catch {
              a = null;
              break l;
            }
            var i = 0, c = -1, s = -1, y = 0, x = 0, N = l, p = null;
            t: for (; ; ) {
              for (var b; N !== a || n !== 0 && N.nodeType !== 3 || (c = i + n), N !== u || e !== 0 && N.nodeType !== 3 || (s = i + e), N.nodeType === 3 && (i += N.nodeValue.length), (b = N.firstChild) !== null; )
                p = N, N = b;
              for (; ; ) {
                if (N === l) break t;
                if (p === a && ++y === n && (c = i), p === u && ++x === e && (s = i), (b = N.nextSibling) !== null) break;
                N = p, p = N.parentNode;
              }
              N = b;
            }
            a = c === -1 || s === -1 ? null : { start: c, end: s };
          } else a = null;
        }
      a = a || { start: 0, end: 0 };
    } else a = null;
    for (sf = { focusedElem: l, selectionRange: a }, li = !1, Xl = t; Xl !== null; )
      if (t = Xl, l = t.child, (t.subtreeFlags & 1028) !== 0 && l !== null)
        l.return = t, Xl = l;
      else
        for (; Xl !== null; ) {
          switch (t = Xl, u = t.alternate, l = t.flags, t.tag) {
            case 0:
              if ((l & 4) !== 0 && (l = t.updateQueue, l = l !== null ? l.events : null, l !== null))
                for (a = 0; a < l.length; a++)
                  n = l[a], n.ref.impl = n.nextImpl;
              break;
            case 11:
            case 15:
              break;
            case 1:
              if ((l & 1024) !== 0 && u !== null) {
                l = void 0, a = t, n = u.memoizedProps, u = u.memoizedState, e = a.stateNode;
                try {
                  var M = Ja(
                    a.type,
                    n
                  );
                  l = e.getSnapshotBeforeUpdate(
                    M,
                    u
                  ), e.__reactInternalSnapshotBeforeUpdate = l;
                } catch (Y) {
                  rl(
                    a,
                    a.return,
                    Y
                  );
                }
              }
              break;
            case 3:
              if ((l & 1024) !== 0) {
                if (l = t.stateNode.containerInfo, a = l.nodeType, a === 9)
                  df(l);
                else if (a === 1)
                  switch (l.nodeName) {
                    case "HEAD":
                    case "HTML":
                    case "BODY":
                      df(l);
                      break;
                    default:
                      l.textContent = "";
                  }
              }
              break;
            case 5:
            case 26:
            case 27:
            case 6:
            case 4:
            case 17:
              break;
            default:
              if ((l & 1024) !== 0) throw Error(o(163));
          }
          if (l = t.sibling, l !== null) {
            l.return = t.return, Xl = l;
            break;
          }
          Xl = t.return;
        }
  }
  function rr(l, t, a) {
    var e = a.flags;
    switch (a.tag) {
      case 0:
      case 11:
      case 15:
        Pt(l, a), e & 4 && En(5, a);
        break;
      case 1:
        if (Pt(l, a), e & 4)
          if (l = a.stateNode, t === null)
            try {
              l.componentDidMount();
            } catch (i) {
              rl(a, a.return, i);
            }
          else {
            var n = Ja(
              a.type,
              t.memoizedProps
            );
            t = t.memoizedState;
            try {
              l.componentDidUpdate(
                n,
                t,
                l.__reactInternalSnapshotBeforeUpdate
              );
            } catch (i) {
              rl(
                a,
                a.return,
                i
              );
            }
          }
        e & 64 && ur(a), e & 512 && xn(a, a.return);
        break;
      case 3:
        if (Pt(l, a), e & 64 && (l = a.updateQueue, l !== null)) {
          if (t = null, a.child !== null)
            switch (a.child.tag) {
              case 27:
              case 5:
                t = a.child.stateNode;
                break;
              case 1:
                t = a.child.stateNode;
            }
          try {
            ks(l, t);
          } catch (i) {
            rl(a, a.return, i);
          }
        }
        break;
      case 27:
        t === null && e & 4 && sr(a);
      case 26:
      case 5:
        Pt(l, a), t === null && e & 4 && cr(a), e & 512 && xn(a, a.return);
        break;
      case 12:
        Pt(l, a);
        break;
      case 31:
        Pt(l, a), e & 4 && mr(l, a);
        break;
      case 13:
        Pt(l, a), e & 4 && vr(l, a), e & 64 && (l = a.memoizedState, l !== null && (l = l.dehydrated, l !== null && (a = Oh.bind(
          null,
          a
        ), kh(l, a))));
        break;
      case 22:
        if (e = a.memoizedState !== null || Ft, !e) {
          t = t !== null && t.memoizedState !== null || Bl, n = Ft;
          var u = Bl;
          Ft = e, (Bl = t) && !u ? la(
            l,
            a,
            (a.subtreeFlags & 8772) !== 0
          ) : Pt(l, a), Ft = n, Bl = u;
        }
        break;
      case 30:
        break;
      default:
        Pt(l, a);
    }
  }
  function dr(l) {
    var t = l.alternate;
    t !== null && (l.alternate = null, dr(t)), l.child = null, l.deletions = null, l.sibling = null, l.tag === 5 && (t = l.stateNode, t !== null && yi(t)), l.stateNode = null, l.return = null, l.dependencies = null, l.memoizedProps = null, l.memoizedState = null, l.pendingProps = null, l.stateNode = null, l.updateQueue = null;
  }
  var Al = null, et = !1;
  function It(l, t, a) {
    for (a = a.child; a !== null; )
      hr(l, t, a), a = a.sibling;
  }
  function hr(l, t, a) {
    if (ot && typeof ot.onCommitFiberUnmount == "function")
      try {
        ot.onCommitFiberUnmount(Ke, a);
      } catch {
      }
    switch (a.tag) {
      case 26:
        Bl || qt(a, t), It(
          l,
          t,
          a
        ), a.memoizedState ? a.memoizedState.count-- : a.stateNode && (a = a.stateNode, a.parentNode.removeChild(a));
        break;
      case 27:
        Bl || qt(a, t);
        var e = Al, n = et;
        za(a.type) && (Al = a.stateNode, et = !1), It(
          l,
          t,
          a
        ), Mn(a.stateNode), Al = e, et = n;
        break;
      case 5:
        Bl || qt(a, t);
      case 6:
        if (e = Al, n = et, Al = null, It(
          l,
          t,
          a
        ), Al = e, et = n, Al !== null)
          if (et)
            try {
              (Al.nodeType === 9 ? Al.body : Al.nodeName === "HTML" ? Al.ownerDocument.body : Al).removeChild(a.stateNode);
            } catch (u) {
              rl(
                a,
                t,
                u
              );
            }
          else
            try {
              Al.removeChild(a.stateNode);
            } catch (u) {
              rl(
                a,
                t,
                u
              );
            }
        break;
      case 18:
        Al !== null && (et ? (l = Al, ud(
          l.nodeType === 9 ? l.body : l.nodeName === "HTML" ? l.ownerDocument.body : l,
          a.stateNode
        ), Ye(l)) : ud(Al, a.stateNode));
        break;
      case 4:
        e = Al, n = et, Al = a.stateNode.containerInfo, et = !0, It(
          l,
          t,
          a
        ), Al = e, et = n;
        break;
      case 0:
      case 11:
      case 14:
      case 15:
        ga(2, a, t), Bl || ga(4, a, t), It(
          l,
          t,
          a
        );
        break;
      case 1:
        Bl || (qt(a, t), e = a.stateNode, typeof e.componentWillUnmount == "function" && ir(
          a,
          t,
          e
        )), It(
          l,
          t,
          a
        );
        break;
      case 21:
        It(
          l,
          t,
          a
        );
        break;
      case 22:
        Bl = (e = Bl) || a.memoizedState !== null, It(
          l,
          t,
          a
        ), Bl = e;
        break;
      default:
        It(
          l,
          t,
          a
        );
    }
  }
  function mr(l, t) {
    if (t.memoizedState === null && (l = t.alternate, l !== null && (l = l.memoizedState, l !== null))) {
      l = l.dehydrated;
      try {
        Ye(l);
      } catch (a) {
        rl(t, t.return, a);
      }
    }
  }
  function vr(l, t) {
    if (t.memoizedState === null && (l = t.alternate, l !== null && (l = l.memoizedState, l !== null && (l = l.dehydrated, l !== null))))
      try {
        Ye(l);
      } catch (a) {
        rl(t, t.return, a);
      }
  }
  function Sh(l) {
    switch (l.tag) {
      case 31:
      case 13:
      case 19:
        var t = l.stateNode;
        return t === null && (t = l.stateNode = new or()), t;
      case 22:
        return l = l.stateNode, t = l._retryCache, t === null && (t = l._retryCache = new or()), t;
      default:
        throw Error(o(435, l.tag));
    }
  }
  function ju(l, t) {
    var a = Sh(l);
    t.forEach(function(e) {
      if (!a.has(e)) {
        a.add(e);
        var n = Uh.bind(null, l, e);
        e.then(n, n);
      }
    });
  }
  function nt(l, t) {
    var a = t.deletions;
    if (a !== null)
      for (var e = 0; e < a.length; e++) {
        var n = a[e], u = l, i = t, c = i;
        l: for (; c !== null; ) {
          switch (c.tag) {
            case 27:
              if (za(c.type)) {
                Al = c.stateNode, et = !1;
                break l;
              }
              break;
            case 5:
              Al = c.stateNode, et = !1;
              break l;
            case 3:
            case 4:
              Al = c.stateNode.containerInfo, et = !0;
              break l;
          }
          c = c.return;
        }
        if (Al === null) throw Error(o(160));
        hr(u, i, n), Al = null, et = !1, u = n.alternate, u !== null && (u.return = null), n.return = null;
      }
    if (t.subtreeFlags & 13886)
      for (t = t.child; t !== null; )
        yr(t, l), t = t.sibling;
  }
  var Ct = null;
  function yr(l, t) {
    var a = l.alternate, e = l.flags;
    switch (l.tag) {
      case 0:
      case 11:
      case 14:
      case 15:
        nt(t, l), ut(l), e & 4 && (ga(3, l, l.return), En(3, l), ga(5, l, l.return));
        break;
      case 1:
        nt(t, l), ut(l), e & 512 && (Bl || a === null || qt(a, a.return)), e & 64 && Ft && (l = l.updateQueue, l !== null && (e = l.callbacks, e !== null && (a = l.shared.hiddenCallbacks, l.shared.hiddenCallbacks = a === null ? e : a.concat(e))));
        break;
      case 26:
        var n = Ct;
        if (nt(t, l), ut(l), e & 512 && (Bl || a === null || qt(a, a.return)), e & 4) {
          var u = a !== null ? a.memoizedState : null;
          if (e = l.memoizedState, a === null)
            if (e === null)
              if (l.stateNode === null) {
                l: {
                  e = l.type, a = l.memoizedProps, n = n.ownerDocument || n;
                  t: switch (e) {
                    case "title":
                      u = n.getElementsByTagName("title")[0], (!u || u[ke] || u[Vl] || u.namespaceURI === "http://www.w3.org/2000/svg" || u.hasAttribute("itemprop")) && (u = n.createElement(e), n.head.insertBefore(
                        u,
                        n.querySelector("head > title")
                      )), kl(u, e, a), u[Vl] = l, Gl(u), e = u;
                      break l;
                    case "link":
                      var i = yd(
                        "link",
                        "href",
                        n
                      ).get(e + (a.href || ""));
                      if (i) {
                        for (var c = 0; c < i.length; c++)
                          if (u = i[c], u.getAttribute("href") === (a.href == null || a.href === "" ? null : a.href) && u.getAttribute("rel") === (a.rel == null ? null : a.rel) && u.getAttribute("title") === (a.title == null ? null : a.title) && u.getAttribute("crossorigin") === (a.crossOrigin == null ? null : a.crossOrigin)) {
                            i.splice(c, 1);
                            break t;
                          }
                      }
                      u = n.createElement(e), kl(u, e, a), n.head.appendChild(u);
                      break;
                    case "meta":
                      if (i = yd(
                        "meta",
                        "content",
                        n
                      ).get(e + (a.content || ""))) {
                        for (c = 0; c < i.length; c++)
                          if (u = i[c], u.getAttribute("content") === (a.content == null ? null : "" + a.content) && u.getAttribute("name") === (a.name == null ? null : a.name) && u.getAttribute("property") === (a.property == null ? null : a.property) && u.getAttribute("http-equiv") === (a.httpEquiv == null ? null : a.httpEquiv) && u.getAttribute("charset") === (a.charSet == null ? null : a.charSet)) {
                            i.splice(c, 1);
                            break t;
                          }
                      }
                      u = n.createElement(e), kl(u, e, a), n.head.appendChild(u);
                      break;
                    default:
                      throw Error(o(468, e));
                  }
                  u[Vl] = l, Gl(u), e = u;
                }
                l.stateNode = e;
              } else
                pd(
                  n,
                  l.type,
                  l.stateNode
                );
            else
              l.stateNode = vd(
                n,
                e,
                l.memoizedProps
              );
          else
            u !== e ? (u === null ? a.stateNode !== null && (a = a.stateNode, a.parentNode.removeChild(a)) : u.count--, e === null ? pd(
              n,
              l.type,
              l.stateNode
            ) : vd(
              n,
              e,
              l.memoizedProps
            )) : e === null && l.stateNode !== null && qc(
              l,
              l.memoizedProps,
              a.memoizedProps
            );
        }
        break;
      case 27:
        nt(t, l), ut(l), e & 512 && (Bl || a === null || qt(a, a.return)), a !== null && e & 4 && qc(
          l,
          l.memoizedProps,
          a.memoizedProps
        );
        break;
      case 5:
        if (nt(t, l), ut(l), e & 512 && (Bl || a === null || qt(a, a.return)), l.flags & 32) {
          n = l.stateNode;
          try {
            ce(n, "");
          } catch (M) {
            rl(l, l.return, M);
          }
        }
        e & 4 && l.stateNode != null && (n = l.memoizedProps, qc(
          l,
          n,
          a !== null ? a.memoizedProps : n
        )), e & 1024 && (Gc = !0);
        break;
      case 6:
        if (nt(t, l), ut(l), e & 4) {
          if (l.stateNode === null)
            throw Error(o(162));
          e = l.memoizedProps, a = l.stateNode;
          try {
            a.nodeValue = e;
          } catch (M) {
            rl(l, l.return, M);
          }
        }
        break;
      case 3:
        if ($u = null, n = Ct, Ct = ku(t.containerInfo), nt(t, l), Ct = n, ut(l), e & 4 && a !== null && a.memoizedState.isDehydrated)
          try {
            Ye(t.containerInfo);
          } catch (M) {
            rl(l, l.return, M);
          }
        Gc && (Gc = !1, pr(l));
        break;
      case 4:
        e = Ct, Ct = ku(
          l.stateNode.containerInfo
        ), nt(t, l), ut(l), Ct = e;
        break;
      case 12:
        nt(t, l), ut(l);
        break;
      case 31:
        nt(t, l), ut(l), e & 4 && (e = l.updateQueue, e !== null && (l.updateQueue = null, ju(l, e)));
        break;
      case 13:
        nt(t, l), ut(l), l.child.flags & 8192 && l.memoizedState !== null != (a !== null && a.memoizedState !== null) && (Bu = Zl()), e & 4 && (e = l.updateQueue, e !== null && (l.updateQueue = null, ju(l, e)));
        break;
      case 22:
        n = l.memoizedState !== null;
        var s = a !== null && a.memoizedState !== null, y = Ft, x = Bl;
        if (Ft = y || n, Bl = x || s, nt(t, l), Bl = x, Ft = y, ut(l), e & 8192)
          l: for (t = l.stateNode, t._visibility = n ? t._visibility & -2 : t._visibility | 1, n && (a === null || s || Ft || Bl || ka(l)), a = null, t = l; ; ) {
            if (t.tag === 5 || t.tag === 26) {
              if (a === null) {
                s = a = t;
                try {
                  if (u = s.stateNode, n)
                    i = u.style, typeof i.setProperty == "function" ? i.setProperty("display", "none", "important") : i.display = "none";
                  else {
                    c = s.stateNode;
                    var N = s.memoizedProps.style, p = N != null && N.hasOwnProperty("display") ? N.display : null;
                    c.style.display = p == null || typeof p == "boolean" ? "" : ("" + p).trim();
                  }
                } catch (M) {
                  rl(s, s.return, M);
                }
              }
            } else if (t.tag === 6) {
              if (a === null) {
                s = t;
                try {
                  s.stateNode.nodeValue = n ? "" : s.memoizedProps;
                } catch (M) {
                  rl(s, s.return, M);
                }
              }
            } else if (t.tag === 18) {
              if (a === null) {
                s = t;
                try {
                  var b = s.stateNode;
                  n ? id(b, !0) : id(s.stateNode, !1);
                } catch (M) {
                  rl(s, s.return, M);
                }
              }
            } else if ((t.tag !== 22 && t.tag !== 23 || t.memoizedState === null || t === l) && t.child !== null) {
              t.child.return = t, t = t.child;
              continue;
            }
            if (t === l) break l;
            for (; t.sibling === null; ) {
              if (t.return === null || t.return === l) break l;
              a === t && (a = null), t = t.return;
            }
            a === t && (a = null), t.sibling.return = t.return, t = t.sibling;
          }
        e & 4 && (e = l.updateQueue, e !== null && (a = e.retryQueue, a !== null && (e.retryQueue = null, ju(l, a))));
        break;
      case 19:
        nt(t, l), ut(l), e & 4 && (e = l.updateQueue, e !== null && (l.updateQueue = null, ju(l, e)));
        break;
      case 30:
        break;
      case 21:
        break;
      default:
        nt(t, l), ut(l);
    }
  }
  function ut(l) {
    var t = l.flags;
    if (t & 2) {
      try {
        for (var a, e = l.return; e !== null; ) {
          if (fr(e)) {
            a = e;
            break;
          }
          e = e.return;
        }
        if (a == null) throw Error(o(160));
        switch (a.tag) {
          case 27:
            var n = a.stateNode, u = Yc(l);
            Cu(l, u, n);
            break;
          case 5:
            var i = a.stateNode;
            a.flags & 32 && (ce(i, ""), a.flags &= -33);
            var c = Yc(l);
            Cu(l, c, i);
            break;
          case 3:
          case 4:
            var s = a.stateNode.containerInfo, y = Yc(l);
            Lc(
              l,
              y,
              s
            );
            break;
          default:
            throw Error(o(161));
        }
      } catch (x) {
        rl(l, l.return, x);
      }
      l.flags &= -3;
    }
    t & 4096 && (l.flags &= -4097);
  }
  function pr(l) {
    if (l.subtreeFlags & 1024)
      for (l = l.child; l !== null; ) {
        var t = l;
        pr(t), t.tag === 5 && t.flags & 1024 && t.stateNode.reset(), l = l.sibling;
      }
  }
  function Pt(l, t) {
    if (t.subtreeFlags & 8772)
      for (t = t.child; t !== null; )
        rr(l, t.alternate, t), t = t.sibling;
  }
  function ka(l) {
    for (l = l.child; l !== null; ) {
      var t = l;
      switch (t.tag) {
        case 0:
        case 11:
        case 14:
        case 15:
          ga(4, t, t.return), ka(t);
          break;
        case 1:
          qt(t, t.return);
          var a = t.stateNode;
          typeof a.componentWillUnmount == "function" && ir(
            t,
            t.return,
            a
          ), ka(t);
          break;
        case 27:
          Mn(t.stateNode);
        case 26:
        case 5:
          qt(t, t.return), ka(t);
          break;
        case 22:
          t.memoizedState === null && ka(t);
          break;
        case 30:
          ka(t);
          break;
        default:
          ka(t);
      }
      l = l.sibling;
    }
  }
  function la(l, t, a) {
    for (a = a && (t.subtreeFlags & 8772) !== 0, t = t.child; t !== null; ) {
      var e = t.alternate, n = l, u = t, i = u.flags;
      switch (u.tag) {
        case 0:
        case 11:
        case 15:
          la(
            n,
            u,
            a
          ), En(4, u);
          break;
        case 1:
          if (la(
            n,
            u,
            a
          ), e = u, n = e.stateNode, typeof n.componentDidMount == "function")
            try {
              n.componentDidMount();
            } catch (y) {
              rl(e, e.return, y);
            }
          if (e = u, n = e.updateQueue, n !== null) {
            var c = e.stateNode;
            try {
              var s = n.shared.hiddenCallbacks;
              if (s !== null)
                for (n.shared.hiddenCallbacks = null, n = 0; n < s.length; n++)
                  Js(s[n], c);
            } catch (y) {
              rl(e, e.return, y);
            }
          }
          a && i & 64 && ur(u), xn(u, u.return);
          break;
        case 27:
          sr(u);
        case 26:
        case 5:
          la(
            n,
            u,
            a
          ), a && e === null && i & 4 && cr(u), xn(u, u.return);
          break;
        case 12:
          la(
            n,
            u,
            a
          );
          break;
        case 31:
          la(
            n,
            u,
            a
          ), a && i & 4 && mr(n, u);
          break;
        case 13:
          la(
            n,
            u,
            a
          ), a && i & 4 && vr(n, u);
          break;
        case 22:
          u.memoizedState === null && la(
            n,
            u,
            a
          ), xn(u, u.return);
          break;
        case 30:
          break;
        default:
          la(
            n,
            u,
            a
          );
      }
      t = t.sibling;
    }
  }
  function Xc(l, t) {
    var a = null;
    l !== null && l.memoizedState !== null && l.memoizedState.cachePool !== null && (a = l.memoizedState.cachePool.pool), l = null, t.memoizedState !== null && t.memoizedState.cachePool !== null && (l = t.memoizedState.cachePool.pool), l !== a && (l != null && l.refCount++, a != null && fn(a));
  }
  function Qc(l, t) {
    l = null, t.alternate !== null && (l = t.alternate.memoizedState.cache), t = t.memoizedState.cache, t !== l && (t.refCount++, l != null && fn(l));
  }
  function jt(l, t, a, e) {
    if (t.subtreeFlags & 10256)
      for (t = t.child; t !== null; )
        gr(
          l,
          t,
          a,
          e
        ), t = t.sibling;
  }
  function gr(l, t, a, e) {
    var n = t.flags;
    switch (t.tag) {
      case 0:
      case 11:
      case 15:
        jt(
          l,
          t,
          a,
          e
        ), n & 2048 && En(9, t);
        break;
      case 1:
        jt(
          l,
          t,
          a,
          e
        );
        break;
      case 3:
        jt(
          l,
          t,
          a,
          e
        ), n & 2048 && (l = null, t.alternate !== null && (l = t.alternate.memoizedState.cache), t = t.memoizedState.cache, t !== l && (t.refCount++, l != null && fn(l)));
        break;
      case 12:
        if (n & 2048) {
          jt(
            l,
            t,
            a,
            e
          ), l = t.stateNode;
          try {
            var u = t.memoizedProps, i = u.id, c = u.onPostCommit;
            typeof c == "function" && c(
              i,
              t.alternate === null ? "mount" : "update",
              l.passiveEffectDuration,
              -0
            );
          } catch (s) {
            rl(t, t.return, s);
          }
        } else
          jt(
            l,
            t,
            a,
            e
          );
        break;
      case 31:
        jt(
          l,
          t,
          a,
          e
        );
        break;
      case 13:
        jt(
          l,
          t,
          a,
          e
        );
        break;
      case 23:
        break;
      case 22:
        u = t.stateNode, i = t.alternate, t.memoizedState !== null ? u._visibility & 2 ? jt(
          l,
          t,
          a,
          e
        ) : An(l, t) : u._visibility & 2 ? jt(
          l,
          t,
          a,
          e
        ) : (u._visibility |= 2, _e(
          l,
          t,
          a,
          e,
          (t.subtreeFlags & 10256) !== 0 || !1
        )), n & 2048 && Xc(i, t);
        break;
      case 24:
        jt(
          l,
          t,
          a,
          e
        ), n & 2048 && Qc(t.alternate, t);
        break;
      default:
        jt(
          l,
          t,
          a,
          e
        );
    }
  }
  function _e(l, t, a, e, n) {
    for (n = n && ((t.subtreeFlags & 10256) !== 0 || !1), t = t.child; t !== null; ) {
      var u = l, i = t, c = a, s = e, y = i.flags;
      switch (i.tag) {
        case 0:
        case 11:
        case 15:
          _e(
            u,
            i,
            c,
            s,
            n
          ), En(8, i);
          break;
        case 23:
          break;
        case 22:
          var x = i.stateNode;
          i.memoizedState !== null ? x._visibility & 2 ? _e(
            u,
            i,
            c,
            s,
            n
          ) : An(
            u,
            i
          ) : (x._visibility |= 2, _e(
            u,
            i,
            c,
            s,
            n
          )), n && y & 2048 && Xc(
            i.alternate,
            i
          );
          break;
        case 24:
          _e(
            u,
            i,
            c,
            s,
            n
          ), n && y & 2048 && Qc(i.alternate, i);
          break;
        default:
          _e(
            u,
            i,
            c,
            s,
            n
          );
      }
      t = t.sibling;
    }
  }
  function An(l, t) {
    if (t.subtreeFlags & 10256)
      for (t = t.child; t !== null; ) {
        var a = l, e = t, n = e.flags;
        switch (e.tag) {
          case 22:
            An(a, e), n & 2048 && Xc(
              e.alternate,
              e
            );
            break;
          case 24:
            An(a, e), n & 2048 && Qc(e.alternate, e);
            break;
          default:
            An(a, e);
        }
        t = t.sibling;
      }
  }
  var Tn = 8192;
  function Oe(l, t, a) {
    if (l.subtreeFlags & Tn)
      for (l = l.child; l !== null; )
        br(
          l,
          t,
          a
        ), l = l.sibling;
  }
  function br(l, t, a) {
    switch (l.tag) {
      case 26:
        Oe(
          l,
          t,
          a
        ), l.flags & Tn && l.memoizedState !== null && im(
          a,
          Ct,
          l.memoizedState,
          l.memoizedProps
        );
        break;
      case 5:
        Oe(
          l,
          t,
          a
        );
        break;
      case 3:
      case 4:
        var e = Ct;
        Ct = ku(l.stateNode.containerInfo), Oe(
          l,
          t,
          a
        ), Ct = e;
        break;
      case 22:
        l.memoizedState === null && (e = l.alternate, e !== null && e.memoizedState !== null ? (e = Tn, Tn = 16777216, Oe(
          l,
          t,
          a
        ), Tn = e) : Oe(
          l,
          t,
          a
        ));
        break;
      default:
        Oe(
          l,
          t,
          a
        );
    }
  }
  function Sr(l) {
    var t = l.alternate;
    if (t !== null && (l = t.child, l !== null)) {
      t.child = null;
      do
        t = l.sibling, l.sibling = null, l = t;
      while (l !== null);
    }
  }
  function zn(l) {
    var t = l.deletions;
    if ((l.flags & 16) !== 0) {
      if (t !== null)
        for (var a = 0; a < t.length; a++) {
          var e = t[a];
          Xl = e, xr(
            e,
            l
          );
        }
      Sr(l);
    }
    if (l.subtreeFlags & 10256)
      for (l = l.child; l !== null; )
        Er(l), l = l.sibling;
  }
  function Er(l) {
    switch (l.tag) {
      case 0:
      case 11:
      case 15:
        zn(l), l.flags & 2048 && ga(9, l, l.return);
        break;
      case 3:
        zn(l);
        break;
      case 12:
        zn(l);
        break;
      case 22:
        var t = l.stateNode;
        l.memoizedState !== null && t._visibility & 2 && (l.return === null || l.return.tag !== 13) ? (t._visibility &= -3, Hu(l)) : zn(l);
        break;
      default:
        zn(l);
    }
  }
  function Hu(l) {
    var t = l.deletions;
    if ((l.flags & 16) !== 0) {
      if (t !== null)
        for (var a = 0; a < t.length; a++) {
          var e = t[a];
          Xl = e, xr(
            e,
            l
          );
        }
      Sr(l);
    }
    for (l = l.child; l !== null; ) {
      switch (t = l, t.tag) {
        case 0:
        case 11:
        case 15:
          ga(8, t, t.return), Hu(t);
          break;
        case 22:
          a = t.stateNode, a._visibility & 2 && (a._visibility &= -3, Hu(t));
          break;
        default:
          Hu(t);
      }
      l = l.sibling;
    }
  }
  function xr(l, t) {
    for (; Xl !== null; ) {
      var a = Xl;
      switch (a.tag) {
        case 0:
        case 11:
        case 15:
          ga(8, a, t);
          break;
        case 23:
        case 22:
          if (a.memoizedState !== null && a.memoizedState.cachePool !== null) {
            var e = a.memoizedState.cachePool.pool;
            e != null && e.refCount++;
          }
          break;
        case 24:
          fn(a.memoizedState.cache);
      }
      if (e = a.child, e !== null) e.return = a, Xl = e;
      else
        l: for (a = l; Xl !== null; ) {
          e = Xl;
          var n = e.sibling, u = e.return;
          if (dr(e), e === a) {
            Xl = null;
            break l;
          }
          if (n !== null) {
            n.return = u, Xl = n;
            break l;
          }
          Xl = u;
        }
    }
  }
  var Eh = {
    getCacheForType: function(l) {
      var t = wl(Cl), a = t.data.get(l);
      return a === void 0 && (a = l(), t.data.set(l, a)), a;
    },
    cacheSignal: function() {
      return wl(Cl).controller.signal;
    }
  }, xh = typeof WeakMap == "function" ? WeakMap : Map, il = 0, bl = null, W = null, F = 0, ol = 0, yt = null, ba = !1, Ue = !1, Zc = !1, ta = 0, Ul = 0, Sa = 0, Wa = 0, Vc = 0, pt = 0, De = 0, Nn = null, it = null, Kc = !1, Bu = 0, Ar = 0, qu = 1 / 0, Yu = null, Ea = null, Ll = 0, xa = null, Me = null, aa = 0, wc = 0, Jc = null, Tr = null, _n = 0, kc = null;
  function gt() {
    return (il & 2) !== 0 && F !== 0 ? F & -F : E.T !== null ? lf() : Lf();
  }
  function zr() {
    if (pt === 0)
      if ((F & 536870912) === 0 || P) {
        var l = wn;
        wn <<= 1, (wn & 3932160) === 0 && (wn = 262144), pt = l;
      } else pt = 536870912;
    return l = mt.current, l !== null && (l.flags |= 32), pt;
  }
  function ct(l, t, a) {
    (l === bl && (ol === 2 || ol === 9) || l.cancelPendingCommit !== null) && (Re(l, 0), Aa(
      l,
      F,
      pt,
      !1
    )), Je(l, a), ((il & 2) === 0 || l !== bl) && (l === bl && ((il & 2) === 0 && (Wa |= a), Ul === 4 && Aa(
      l,
      F,
      pt,
      !1
    )), Yt(l));
  }
  function Nr(l, t, a) {
    if ((il & 6) !== 0) throw Error(o(327));
    var e = !a && (t & 127) === 0 && (t & l.expiredLanes) === 0 || we(l, t), n = e ? zh(l, t) : $c(l, t, !0), u = e;
    do {
      if (n === 0) {
        Ue && !e && Aa(l, t, 0, !1);
        break;
      } else {
        if (a = l.current.alternate, u && !Ah(a)) {
          n = $c(l, t, !1), u = !1;
          continue;
        }
        if (n === 2) {
          if (u = t, l.errorRecoveryDisabledLanes & u)
            var i = 0;
          else
            i = l.pendingLanes & -536870913, i = i !== 0 ? i : i & 536870912 ? 536870912 : 0;
          if (i !== 0) {
            t = i;
            l: {
              var c = l;
              n = Nn;
              var s = c.current.memoizedState.isDehydrated;
              if (s && (Re(c, i).flags |= 256), i = $c(
                c,
                i,
                !1
              ), i !== 2) {
                if (Zc && !s) {
                  c.errorRecoveryDisabledLanes |= u, Wa |= u, n = 4;
                  break l;
                }
                u = it, it = n, u !== null && (it === null ? it = u : it.push.apply(
                  it,
                  u
                ));
              }
              n = i;
            }
            if (u = !1, n !== 2) continue;
          }
        }
        if (n === 1) {
          Re(l, 0), Aa(l, t, 0, !0);
          break;
        }
        l: {
          switch (e = l, u = n, u) {
            case 0:
            case 1:
              throw Error(o(345));
            case 4:
              if ((t & 4194048) !== t) break;
            case 6:
              Aa(
                e,
                t,
                pt,
                !ba
              );
              break l;
            case 2:
              it = null;
              break;
            case 3:
            case 5:
              break;
            default:
              throw Error(o(329));
          }
          if ((t & 62914560) === t && (n = Bu + 300 - Zl(), 10 < n)) {
            if (Aa(
              e,
              t,
              pt,
              !ba
            ), kn(e, 0, !0) !== 0) break l;
            aa = t, e.timeoutHandle = ed(
              _r.bind(
                null,
                e,
                a,
                it,
                Yu,
                Kc,
                t,
                pt,
                Wa,
                De,
                ba,
                u,
                "Throttled",
                -0,
                0
              ),
              n
            );
            break l;
          }
          _r(
            e,
            a,
            it,
            Yu,
            Kc,
            t,
            pt,
            Wa,
            De,
            ba,
            u,
            null,
            -0,
            0
          );
        }
      }
      break;
    } while (!0);
    Yt(l);
  }
  function _r(l, t, a, e, n, u, i, c, s, y, x, N, p, b) {
    if (l.timeoutHandle = -1, N = t.subtreeFlags, N & 8192 || (N & 16785408) === 16785408) {
      N = {
        stylesheets: null,
        count: 0,
        imgCount: 0,
        imgBytes: 0,
        suspenseyImages: [],
        waitingForImages: !0,
        waitingForViewTransition: !1,
        unsuspend: Xt
      }, br(
        t,
        u,
        N
      );
      var M = (u & 62914560) === u ? Bu - Zl() : (u & 4194048) === u ? Ar - Zl() : 0;
      if (M = cm(
        N,
        M
      ), M !== null) {
        aa = u, l.cancelPendingCommit = M(
          Hr.bind(
            null,
            l,
            t,
            u,
            a,
            e,
            n,
            i,
            c,
            s,
            x,
            N,
            null,
            p,
            b
          )
        ), Aa(l, u, i, !y);
        return;
      }
    }
    Hr(
      l,
      t,
      u,
      a,
      e,
      n,
      i,
      c,
      s
    );
  }
  function Ah(l) {
    for (var t = l; ; ) {
      var a = t.tag;
      if ((a === 0 || a === 11 || a === 15) && t.flags & 16384 && (a = t.updateQueue, a !== null && (a = a.stores, a !== null)))
        for (var e = 0; e < a.length; e++) {
          var n = a[e], u = n.getSnapshot;
          n = n.value;
          try {
            if (!dt(u(), n)) return !1;
          } catch {
            return !1;
          }
        }
      if (a = t.child, t.subtreeFlags & 16384 && a !== null)
        a.return = t, t = a;
      else {
        if (t === l) break;
        for (; t.sibling === null; ) {
          if (t.return === null || t.return === l) return !0;
          t = t.return;
        }
        t.sibling.return = t.return, t = t.sibling;
      }
    }
    return !0;
  }
  function Aa(l, t, a, e) {
    t &= ~Vc, t &= ~Wa, l.suspendedLanes |= t, l.pingedLanes &= ~t, e && (l.warmLanes |= t), e = l.expirationTimes;
    for (var n = t; 0 < n; ) {
      var u = 31 - rt(n), i = 1 << u;
      e[u] = -1, n &= ~i;
    }
    a !== 0 && Bf(l, a, t);
  }
  function Lu() {
    return (il & 6) === 0 ? (On(0), !1) : !0;
  }
  function Wc() {
    if (W !== null) {
      if (ol === 0)
        var l = W.return;
      else
        l = W, Kt = Ga = null, rc(l), xe = null, on = 0, l = W;
      for (; l !== null; )
        nr(l.alternate, l), l = l.return;
      W = null;
    }
  }
  function Re(l, t) {
    var a = l.timeoutHandle;
    a !== -1 && (l.timeoutHandle = -1, Zh(a)), a = l.cancelPendingCommit, a !== null && (l.cancelPendingCommit = null, a()), aa = 0, Wc(), bl = l, W = a = Zt(l.current, null), F = t, ol = 0, yt = null, ba = !1, Ue = we(l, t), Zc = !1, De = pt = Vc = Wa = Sa = Ul = 0, it = Nn = null, Kc = !1, (t & 8) !== 0 && (t |= t & 32);
    var e = l.entangledLanes;
    if (e !== 0)
      for (l = l.entanglements, e &= t; 0 < e; ) {
        var n = 31 - rt(e), u = 1 << n;
        t |= l[n], e &= ~u;
      }
    return ta = t, iu(), a;
  }
  function Or(l, t) {
    w = null, E.H = gn, t === Ee || t === mu ? (t = Zs(), ol = 3) : t === Pi ? (t = Zs(), ol = 4) : ol = t === _c ? 8 : t !== null && typeof t == "object" && typeof t.then == "function" ? 6 : 1, yt = t, W === null && (Ul = 1, Ou(
      l,
      At(t, l.current)
    ));
  }
  function Ur() {
    var l = mt.current;
    return l === null ? !0 : (F & 4194048) === F ? _t === null : (F & 62914560) === F || (F & 536870912) !== 0 ? l === _t : !1;
  }
  function Dr() {
    var l = E.H;
    return E.H = gn, l === null ? gn : l;
  }
  function Mr() {
    var l = E.A;
    return E.A = Eh, l;
  }
  function Gu() {
    Ul = 4, ba || (F & 4194048) !== F && mt.current !== null || (Ue = !0), (Sa & 134217727) === 0 && (Wa & 134217727) === 0 || bl === null || Aa(
      bl,
      F,
      pt,
      !1
    );
  }
  function $c(l, t, a) {
    var e = il;
    il |= 2;
    var n = Dr(), u = Mr();
    (bl !== l || F !== t) && (Yu = null, Re(l, t)), t = !1;
    var i = Ul;
    l: do
      try {
        if (ol !== 0 && W !== null) {
          var c = W, s = yt;
          switch (ol) {
            case 8:
              Wc(), i = 6;
              break l;
            case 3:
            case 2:
            case 9:
            case 6:
              mt.current === null && (t = !0);
              var y = ol;
              if (ol = 0, yt = null, Ce(l, c, s, y), a && Ue) {
                i = 0;
                break l;
              }
              break;
            default:
              y = ol, ol = 0, yt = null, Ce(l, c, s, y);
          }
        }
        Th(), i = Ul;
        break;
      } catch (x) {
        Or(l, x);
      }
    while (!0);
    return t && l.shellSuspendCounter++, Kt = Ga = null, il = e, E.H = n, E.A = u, W === null && (bl = null, F = 0, iu()), i;
  }
  function Th() {
    for (; W !== null; ) Rr(W);
  }
  function zh(l, t) {
    var a = il;
    il |= 2;
    var e = Dr(), n = Mr();
    bl !== l || F !== t ? (Yu = null, qu = Zl() + 500, Re(l, t)) : Ue = we(
      l,
      t
    );
    l: do
      try {
        if (ol !== 0 && W !== null) {
          t = W;
          var u = yt;
          t: switch (ol) {
            case 1:
              ol = 0, yt = null, Ce(l, t, u, 1);
              break;
            case 2:
            case 9:
              if (Xs(u)) {
                ol = 0, yt = null, Cr(t);
                break;
              }
              t = function() {
                ol !== 2 && ol !== 9 || bl !== l || (ol = 7), Yt(l);
              }, u.then(t, t);
              break l;
            case 3:
              ol = 7;
              break l;
            case 4:
              ol = 5;
              break l;
            case 7:
              Xs(u) ? (ol = 0, yt = null, Cr(t)) : (ol = 0, yt = null, Ce(l, t, u, 7));
              break;
            case 5:
              var i = null;
              switch (W.tag) {
                case 26:
                  i = W.memoizedState;
                case 5:
                case 27:
                  var c = W;
                  if (i ? gd(i) : c.stateNode.complete) {
                    ol = 0, yt = null;
                    var s = c.sibling;
                    if (s !== null) W = s;
                    else {
                      var y = c.return;
                      y !== null ? (W = y, Xu(y)) : W = null;
                    }
                    break t;
                  }
              }
              ol = 0, yt = null, Ce(l, t, u, 5);
              break;
            case 6:
              ol = 0, yt = null, Ce(l, t, u, 6);
              break;
            case 8:
              Wc(), Ul = 6;
              break l;
            default:
              throw Error(o(462));
          }
        }
        Nh();
        break;
      } catch (x) {
        Or(l, x);
      }
    while (!0);
    return Kt = Ga = null, E.H = e, E.A = n, il = a, W !== null ? 0 : (bl = null, F = 0, iu(), Ul);
  }
  function Nh() {
    for (; W !== null && !Ze(); )
      Rr(W);
  }
  function Rr(l) {
    var t = ar(l.alternate, l, ta);
    l.memoizedProps = l.pendingProps, t === null ? Xu(l) : W = t;
  }
  function Cr(l) {
    var t = l, a = t.alternate;
    switch (t.tag) {
      case 15:
      case 0:
        t = $o(
          a,
          t,
          t.pendingProps,
          t.type,
          void 0,
          F
        );
        break;
      case 11:
        t = $o(
          a,
          t,
          t.pendingProps,
          t.type.render,
          t.ref,
          F
        );
        break;
      case 5:
        rc(t);
      default:
        nr(a, t), t = W = Ds(t, ta), t = ar(a, t, ta);
    }
    l.memoizedProps = l.pendingProps, t === null ? Xu(l) : W = t;
  }
  function Ce(l, t, a, e) {
    Kt = Ga = null, rc(t), xe = null, on = 0;
    var n = t.return;
    try {
      if (mh(
        l,
        n,
        t,
        a,
        F
      )) {
        Ul = 1, Ou(
          l,
          At(a, l.current)
        ), W = null;
        return;
      }
    } catch (u) {
      if (n !== null) throw W = n, u;
      Ul = 1, Ou(
        l,
        At(a, l.current)
      ), W = null;
      return;
    }
    t.flags & 32768 ? (P || e === 1 ? l = !0 : Ue || (F & 536870912) !== 0 ? l = !1 : (ba = l = !0, (e === 2 || e === 9 || e === 3 || e === 6) && (e = mt.current, e !== null && e.tag === 13 && (e.flags |= 16384))), jr(t, l)) : Xu(t);
  }
  function Xu(l) {
    var t = l;
    do {
      if ((t.flags & 32768) !== 0) {
        jr(
          t,
          ba
        );
        return;
      }
      l = t.return;
      var a = ph(
        t.alternate,
        t,
        ta
      );
      if (a !== null) {
        W = a;
        return;
      }
      if (t = t.sibling, t !== null) {
        W = t;
        return;
      }
      W = t = l;
    } while (t !== null);
    Ul === 0 && (Ul = 5);
  }
  function jr(l, t) {
    do {
      var a = gh(l.alternate, l);
      if (a !== null) {
        a.flags &= 32767, W = a;
        return;
      }
      if (a = l.return, a !== null && (a.flags |= 32768, a.subtreeFlags = 0, a.deletions = null), !t && (l = l.sibling, l !== null)) {
        W = l;
        return;
      }
      W = l = a;
    } while (l !== null);
    Ul = 6, W = null;
  }
  function Hr(l, t, a, e, n, u, i, c, s) {
    l.cancelPendingCommit = null;
    do
      Qu();
    while (Ll !== 0);
    if ((il & 6) !== 0) throw Error(o(327));
    if (t !== null) {
      if (t === l.current) throw Error(o(177));
      if (u = t.lanes | t.childLanes, u |= Yi, u0(
        l,
        a,
        u,
        i,
        c,
        s
      ), l === bl && (W = bl = null, F = 0), Me = t, xa = l, aa = a, wc = u, Jc = n, Tr = e, (t.subtreeFlags & 10256) !== 0 || (t.flags & 10256) !== 0 ? (l.callbackNode = null, l.callbackPriority = 0, Dh(Vn, function() {
        return Gr(), null;
      })) : (l.callbackNode = null, l.callbackPriority = 0), e = (t.flags & 13878) !== 0, (t.subtreeFlags & 13878) !== 0 || e) {
        e = E.T, E.T = null, n = _.p, _.p = 2, i = il, il |= 4;
        try {
          bh(l, t, a);
        } finally {
          il = i, _.p = n, E.T = e;
        }
      }
      Ll = 1, Br(), qr(), Yr();
    }
  }
  function Br() {
    if (Ll === 1) {
      Ll = 0;
      var l = xa, t = Me, a = (t.flags & 13878) !== 0;
      if ((t.subtreeFlags & 13878) !== 0 || a) {
        a = E.T, E.T = null;
        var e = _.p;
        _.p = 2;
        var n = il;
        il |= 4;
        try {
          yr(t, l);
          var u = sf, i = Es(l.containerInfo), c = u.focusedElem, s = u.selectionRange;
          if (i !== c && c && c.ownerDocument && Ss(
            c.ownerDocument.documentElement,
            c
          )) {
            if (s !== null && Ci(c)) {
              var y = s.start, x = s.end;
              if (x === void 0 && (x = y), "selectionStart" in c)
                c.selectionStart = y, c.selectionEnd = Math.min(
                  x,
                  c.value.length
                );
              else {
                var N = c.ownerDocument || document, p = N && N.defaultView || window;
                if (p.getSelection) {
                  var b = p.getSelection(), M = c.textContent.length, Y = Math.min(s.start, M), pl = s.end === void 0 ? Y : Math.min(s.end, M);
                  !b.extend && Y > pl && (i = pl, pl = Y, Y = i);
                  var m = bs(
                    c,
                    Y
                  ), r = bs(
                    c,
                    pl
                  );
                  if (m && r && (b.rangeCount !== 1 || b.anchorNode !== m.node || b.anchorOffset !== m.offset || b.focusNode !== r.node || b.focusOffset !== r.offset)) {
                    var v = N.createRange();
                    v.setStart(m.node, m.offset), b.removeAllRanges(), Y > pl ? (b.addRange(v), b.extend(r.node, r.offset)) : (v.setEnd(r.node, r.offset), b.addRange(v));
                  }
                }
              }
            }
            for (N = [], b = c; b = b.parentNode; )
              b.nodeType === 1 && N.push({
                element: b,
                left: b.scrollLeft,
                top: b.scrollTop
              });
            for (typeof c.focus == "function" && c.focus(), c = 0; c < N.length; c++) {
              var A = N[c];
              A.element.scrollLeft = A.left, A.element.scrollTop = A.top;
            }
          }
          li = !!ff, sf = ff = null;
        } finally {
          il = n, _.p = e, E.T = a;
        }
      }
      l.current = t, Ll = 2;
    }
  }
  function qr() {
    if (Ll === 2) {
      Ll = 0;
      var l = xa, t = Me, a = (t.flags & 8772) !== 0;
      if ((t.subtreeFlags & 8772) !== 0 || a) {
        a = E.T, E.T = null;
        var e = _.p;
        _.p = 2;
        var n = il;
        il |= 4;
        try {
          rr(l, t.alternate, t);
        } finally {
          il = n, _.p = e, E.T = a;
        }
      }
      Ll = 3;
    }
  }
  function Yr() {
    if (Ll === 4 || Ll === 3) {
      Ll = 0, G();
      var l = xa, t = Me, a = aa, e = Tr;
      (t.subtreeFlags & 10256) !== 0 || (t.flags & 10256) !== 0 ? Ll = 5 : (Ll = 0, Me = xa = null, Lr(l, l.pendingLanes));
      var n = l.pendingLanes;
      if (n === 0 && (Ea = null), mi(a), t = t.stateNode, ot && typeof ot.onCommitFiberRoot == "function")
        try {
          ot.onCommitFiberRoot(
            Ke,
            t,
            void 0,
            (t.current.flags & 128) === 128
          );
        } catch {
        }
      if (e !== null) {
        t = E.T, n = _.p, _.p = 2, E.T = null;
        try {
          for (var u = l.onRecoverableError, i = 0; i < e.length; i++) {
            var c = e[i];
            u(c.value, {
              componentStack: c.stack
            });
          }
        } finally {
          E.T = t, _.p = n;
        }
      }
      (aa & 3) !== 0 && Qu(), Yt(l), n = l.pendingLanes, (a & 261930) !== 0 && (n & 42) !== 0 ? l === kc ? _n++ : (_n = 0, kc = l) : _n = 0, On(0);
    }
  }
  function Lr(l, t) {
    (l.pooledCacheLanes &= t) === 0 && (t = l.pooledCache, t != null && (l.pooledCache = null, fn(t)));
  }
  function Qu() {
    return Br(), qr(), Yr(), Gr();
  }
  function Gr() {
    if (Ll !== 5) return !1;
    var l = xa, t = wc;
    wc = 0;
    var a = mi(aa), e = E.T, n = _.p;
    try {
      _.p = 32 > a ? 32 : a, E.T = null, a = Jc, Jc = null;
      var u = xa, i = aa;
      if (Ll = 0, Me = xa = null, aa = 0, (il & 6) !== 0) throw Error(o(331));
      var c = il;
      if (il |= 4, Er(u.current), gr(
        u,
        u.current,
        i,
        a
      ), il = c, On(0, !1), ot && typeof ot.onPostCommitFiberRoot == "function")
        try {
          ot.onPostCommitFiberRoot(Ke, u);
        } catch {
        }
      return !0;
    } finally {
      _.p = n, E.T = e, Lr(l, t);
    }
  }
  function Xr(l, t, a) {
    t = At(a, t), t = Nc(l.stateNode, t, 2), l = va(l, t, 2), l !== null && (Je(l, 2), Yt(l));
  }
  function rl(l, t, a) {
    if (l.tag === 3)
      Xr(l, l, a);
    else
      for (; t !== null; ) {
        if (t.tag === 3) {
          Xr(
            t,
            l,
            a
          );
          break;
        } else if (t.tag === 1) {
          var e = t.stateNode;
          if (typeof t.type.getDerivedStateFromError == "function" || typeof e.componentDidCatch == "function" && (Ea === null || !Ea.has(e))) {
            l = At(a, l), a = Qo(2), e = va(t, a, 2), e !== null && (Zo(
              a,
              e,
              t,
              l
            ), Je(e, 2), Yt(e));
            break;
          }
        }
        t = t.return;
      }
  }
  function Fc(l, t, a) {
    var e = l.pingCache;
    if (e === null) {
      e = l.pingCache = new xh();
      var n = /* @__PURE__ */ new Set();
      e.set(t, n);
    } else
      n = e.get(t), n === void 0 && (n = /* @__PURE__ */ new Set(), e.set(t, n));
    n.has(a) || (Zc = !0, n.add(a), l = _h.bind(null, l, t, a), t.then(l, l));
  }
  function _h(l, t, a) {
    var e = l.pingCache;
    e !== null && e.delete(t), l.pingedLanes |= l.suspendedLanes & a, l.warmLanes &= ~a, bl === l && (F & a) === a && (Ul === 4 || Ul === 3 && (F & 62914560) === F && 300 > Zl() - Bu ? (il & 2) === 0 && Re(l, 0) : Vc |= a, De === F && (De = 0)), Yt(l);
  }
  function Qr(l, t) {
    t === 0 && (t = Hf()), l = qa(l, t), l !== null && (Je(l, t), Yt(l));
  }
  function Oh(l) {
    var t = l.memoizedState, a = 0;
    t !== null && (a = t.retryLane), Qr(l, a);
  }
  function Uh(l, t) {
    var a = 0;
    switch (l.tag) {
      case 31:
      case 13:
        var e = l.stateNode, n = l.memoizedState;
        n !== null && (a = n.retryLane);
        break;
      case 19:
        e = l.stateNode;
        break;
      case 22:
        e = l.stateNode._retryCache;
        break;
      default:
        throw Error(o(314));
    }
    e !== null && e.delete(t), Qr(l, a);
  }
  function Dh(l, t) {
    return Lt(l, t);
  }
  var Zu = null, je = null, Ic = !1, Vu = !1, Pc = !1, Ta = 0;
  function Yt(l) {
    l !== je && l.next === null && (je === null ? Zu = je = l : je = je.next = l), Vu = !0, Ic || (Ic = !0, Rh());
  }
  function On(l, t) {
    if (!Pc && Vu) {
      Pc = !0;
      do
        for (var a = !1, e = Zu; e !== null; ) {
          if (l !== 0) {
            var n = e.pendingLanes;
            if (n === 0) var u = 0;
            else {
              var i = e.suspendedLanes, c = e.pingedLanes;
              u = (1 << 31 - rt(42 | l) + 1) - 1, u &= n & ~(i & ~c), u = u & 201326741 ? u & 201326741 | 1 : u ? u | 2 : 0;
            }
            u !== 0 && (a = !0, wr(e, u));
          } else
            u = F, u = kn(
              e,
              e === bl ? u : 0,
              e.cancelPendingCommit !== null || e.timeoutHandle !== -1
            ), (u & 3) === 0 || we(e, u) || (a = !0, wr(e, u));
          e = e.next;
        }
      while (a);
      Pc = !1;
    }
  }
  function Mh() {
    Zr();
  }
  function Zr() {
    Vu = Ic = !1;
    var l = 0;
    Ta !== 0 && Qh() && (l = Ta);
    for (var t = Zl(), a = null, e = Zu; e !== null; ) {
      var n = e.next, u = Vr(e, t);
      u === 0 ? (e.next = null, a === null ? Zu = n : a.next = n, n === null && (je = a)) : (a = e, (l !== 0 || (u & 3) !== 0) && (Vu = !0)), e = n;
    }
    Ll !== 0 && Ll !== 5 || On(l), Ta !== 0 && (Ta = 0);
  }
  function Vr(l, t) {
    for (var a = l.suspendedLanes, e = l.pingedLanes, n = l.expirationTimes, u = l.pendingLanes & -62914561; 0 < u; ) {
      var i = 31 - rt(u), c = 1 << i, s = n[i];
      s === -1 ? ((c & a) === 0 || (c & e) !== 0) && (n[i] = n0(c, t)) : s <= t && (l.expiredLanes |= c), u &= ~c;
    }
    if (t = bl, a = F, a = kn(
      l,
      l === t ? a : 0,
      l.cancelPendingCommit !== null || l.timeoutHandle !== -1
    ), e = l.callbackNode, a === 0 || l === t && (ol === 2 || ol === 9) || l.cancelPendingCommit !== null)
      return e !== null && e !== null && Qe(e), l.callbackNode = null, l.callbackPriority = 0;
    if ((a & 3) === 0 || we(l, a)) {
      if (t = a & -a, t === l.callbackPriority) return t;
      switch (e !== null && Qe(e), mi(a)) {
        case 2:
        case 8:
          a = Zn;
          break;
        case 32:
          a = Vn;
          break;
        case 268435456:
          a = jf;
          break;
        default:
          a = Vn;
      }
      return e = Kr.bind(null, l), a = Lt(a, e), l.callbackPriority = t, l.callbackNode = a, t;
    }
    return e !== null && e !== null && Qe(e), l.callbackPriority = 2, l.callbackNode = null, 2;
  }
  function Kr(l, t) {
    if (Ll !== 0 && Ll !== 5)
      return l.callbackNode = null, l.callbackPriority = 0, null;
    var a = l.callbackNode;
    if (Qu() && l.callbackNode !== a)
      return null;
    var e = F;
    return e = kn(
      l,
      l === bl ? e : 0,
      l.cancelPendingCommit !== null || l.timeoutHandle !== -1
    ), e === 0 ? null : (Nr(l, e, t), Vr(l, Zl()), l.callbackNode != null && l.callbackNode === a ? Kr.bind(null, l) : null);
  }
  function wr(l, t) {
    if (Qu()) return null;
    Nr(l, t, !0);
  }
  function Rh() {
    Vh(function() {
      (il & 6) !== 0 ? Lt(
        Ve,
        Mh
      ) : Zr();
    });
  }
  function lf() {
    if (Ta === 0) {
      var l = be;
      l === 0 && (l = Kn, Kn <<= 1, (Kn & 261888) === 0 && (Kn = 256)), Ta = l;
    }
    return Ta;
  }
  function Jr(l) {
    return l == null || typeof l == "symbol" || typeof l == "boolean" ? null : typeof l == "function" ? l : In("" + l);
  }
  function kr(l, t) {
    var a = t.ownerDocument.createElement("input");
    return a.name = t.name, a.value = t.value, l.id && a.setAttribute("form", l.id), t.parentNode.insertBefore(a, t), l = new FormData(l), a.parentNode.removeChild(a), l;
  }
  function Ch(l, t, a, e, n) {
    if (t === "submit" && a && a.stateNode === n) {
      var u = Jr(
        (n[tt] || null).action
      ), i = e.submitter;
      i && (t = (t = i[tt] || null) ? Jr(t.formAction) : i.getAttribute("formAction"), t !== null && (u = t, i = null));
      var c = new au(
        "action",
        "action",
        null,
        e,
        n
      );
      l.push({
        event: c,
        listeners: [
          {
            instance: null,
            listener: function() {
              if (e.defaultPrevented) {
                if (Ta !== 0) {
                  var s = i ? kr(n, i) : new FormData(n);
                  Sc(
                    a,
                    {
                      pending: !0,
                      data: s,
                      method: n.method,
                      action: u
                    },
                    null,
                    s
                  );
                }
              } else
                typeof u == "function" && (c.preventDefault(), s = i ? kr(n, i) : new FormData(n), Sc(
                  a,
                  {
                    pending: !0,
                    data: s,
                    method: n.method,
                    action: u
                  },
                  u,
                  s
                ));
            },
            currentTarget: n
          }
        ]
      });
    }
  }
  for (var tf = 0; tf < qi.length; tf++) {
    var af = qi[tf], jh = af.toLowerCase(), Hh = af[0].toUpperCase() + af.slice(1);
    Rt(
      jh,
      "on" + Hh
    );
  }
  Rt(Ts, "onAnimationEnd"), Rt(zs, "onAnimationIteration"), Rt(Ns, "onAnimationStart"), Rt("dblclick", "onDoubleClick"), Rt("focusin", "onFocus"), Rt("focusout", "onBlur"), Rt(F0, "onTransitionRun"), Rt(I0, "onTransitionStart"), Rt(P0, "onTransitionCancel"), Rt(_s, "onTransitionEnd"), ue("onMouseEnter", ["mouseout", "mouseover"]), ue("onMouseLeave", ["mouseout", "mouseover"]), ue("onPointerEnter", ["pointerout", "pointerover"]), ue("onPointerLeave", ["pointerout", "pointerover"]), Ca(
    "onChange",
    "change click focusin focusout input keydown keyup selectionchange".split(" ")
  ), Ca(
    "onSelect",
    "focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(
      " "
    )
  ), Ca("onBeforeInput", [
    "compositionend",
    "keypress",
    "textInput",
    "paste"
  ]), Ca(
    "onCompositionEnd",
    "compositionend focusout keydown keypress keyup mousedown".split(" ")
  ), Ca(
    "onCompositionStart",
    "compositionstart focusout keydown keypress keyup mousedown".split(" ")
  ), Ca(
    "onCompositionUpdate",
    "compositionupdate focusout keydown keypress keyup mousedown".split(" ")
  );
  var Un = "abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(
    " "
  ), Bh = new Set(
    "beforetoggle cancel close invalid load scroll scrollend toggle".split(" ").concat(Un)
  );
  function Wr(l, t) {
    t = (t & 4) !== 0;
    for (var a = 0; a < l.length; a++) {
      var e = l[a], n = e.event;
      e = e.listeners;
      l: {
        var u = void 0;
        if (t)
          for (var i = e.length - 1; 0 <= i; i--) {
            var c = e[i], s = c.instance, y = c.currentTarget;
            if (c = c.listener, s !== u && n.isPropagationStopped())
              break l;
            u = c, n.currentTarget = y;
            try {
              u(n);
            } catch (x) {
              uu(x);
            }
            n.currentTarget = null, u = s;
          }
        else
          for (i = 0; i < e.length; i++) {
            if (c = e[i], s = c.instance, y = c.currentTarget, c = c.listener, s !== u && n.isPropagationStopped())
              break l;
            u = c, n.currentTarget = y;
            try {
              u(n);
            } catch (x) {
              uu(x);
            }
            n.currentTarget = null, u = s;
          }
      }
    }
  }
  function $(l, t) {
    var a = t[vi];
    a === void 0 && (a = t[vi] = /* @__PURE__ */ new Set());
    var e = l + "__bubble";
    a.has(e) || ($r(t, l, 2, !1), a.add(e));
  }
  function ef(l, t, a) {
    var e = 0;
    t && (e |= 4), $r(
      a,
      l,
      e,
      t
    );
  }
  var Ku = "_reactListening" + Math.random().toString(36).slice(2);
  function nf(l) {
    if (!l[Ku]) {
      l[Ku] = !0, Qf.forEach(function(a) {
        a !== "selectionchange" && (Bh.has(a) || ef(a, !1, l), ef(a, !0, l));
      });
      var t = l.nodeType === 9 ? l : l.ownerDocument;
      t === null || t[Ku] || (t[Ku] = !0, ef("selectionchange", !1, t));
    }
  }
  function $r(l, t, a, e) {
    switch (zd(t)) {
      case 2:
        var n = om;
        break;
      case 8:
        n = rm;
        break;
      default:
        n = Sf;
    }
    a = n.bind(
      null,
      t,
      a,
      l
    ), n = void 0, !Ti || t !== "touchstart" && t !== "touchmove" && t !== "wheel" || (n = !0), e ? n !== void 0 ? l.addEventListener(t, a, {
      capture: !0,
      passive: n
    }) : l.addEventListener(t, a, !0) : n !== void 0 ? l.addEventListener(t, a, {
      passive: n
    }) : l.addEventListener(t, a, !1);
  }
  function uf(l, t, a, e, n) {
    var u = e;
    if ((t & 1) === 0 && (t & 2) === 0 && e !== null)
      l: for (; ; ) {
        if (e === null) return;
        var i = e.tag;
        if (i === 3 || i === 4) {
          var c = e.stateNode.containerInfo;
          if (c === n) break;
          if (i === 4)
            for (i = e.return; i !== null; ) {
              var s = i.tag;
              if ((s === 3 || s === 4) && i.stateNode.containerInfo === n)
                return;
              i = i.return;
            }
          for (; c !== null; ) {
            if (i = ae(c), i === null) return;
            if (s = i.tag, s === 5 || s === 6 || s === 26 || s === 27) {
              e = u = i;
              continue l;
            }
            c = c.parentNode;
          }
        }
        e = e.return;
      }
    ls(function() {
      var y = u, x = xi(a), N = [];
      l: {
        var p = Os.get(l);
        if (p !== void 0) {
          var b = au, M = l;
          switch (l) {
            case "keypress":
              if (lu(a) === 0) break l;
            case "keydown":
            case "keyup":
              b = U0;
              break;
            case "focusin":
              M = "focus", b = Oi;
              break;
            case "focusout":
              M = "blur", b = Oi;
              break;
            case "beforeblur":
            case "afterblur":
              b = Oi;
              break;
            case "click":
              if (a.button === 2) break l;
            case "auxclick":
            case "dblclick":
            case "mousedown":
            case "mousemove":
            case "mouseup":
            case "mouseout":
            case "mouseover":
            case "contextmenu":
              b = es;
              break;
            case "drag":
            case "dragend":
            case "dragenter":
            case "dragexit":
            case "dragleave":
            case "dragover":
            case "dragstart":
            case "drop":
              b = p0;
              break;
            case "touchcancel":
            case "touchend":
            case "touchmove":
            case "touchstart":
              b = R0;
              break;
            case Ts:
            case zs:
            case Ns:
              b = S0;
              break;
            case _s:
              b = j0;
              break;
            case "scroll":
            case "scrollend":
              b = v0;
              break;
            case "wheel":
              b = B0;
              break;
            case "copy":
            case "cut":
            case "paste":
              b = x0;
              break;
            case "gotpointercapture":
            case "lostpointercapture":
            case "pointercancel":
            case "pointerdown":
            case "pointermove":
            case "pointerout":
            case "pointerover":
            case "pointerup":
              b = us;
              break;
            case "toggle":
            case "beforetoggle":
              b = Y0;
          }
          var Y = (t & 4) !== 0, pl = !Y && (l === "scroll" || l === "scrollend"), m = Y ? p !== null ? p + "Capture" : null : p;
          Y = [];
          for (var r = y, v; r !== null; ) {
            var A = r;
            if (v = A.stateNode, A = A.tag, A !== 5 && A !== 26 && A !== 27 || v === null || m === null || (A = $e(r, m), A != null && Y.push(
              Dn(r, A, v)
            )), pl) break;
            r = r.return;
          }
          0 < Y.length && (p = new b(
            p,
            M,
            null,
            a,
            x
          ), N.push({ event: p, listeners: Y }));
        }
      }
      if ((t & 7) === 0) {
        l: {
          if (p = l === "mouseover" || l === "pointerover", b = l === "mouseout" || l === "pointerout", p && a !== Ei && (M = a.relatedTarget || a.fromElement) && (ae(M) || M[te]))
            break l;
          if ((b || p) && (p = x.window === x ? x : (p = x.ownerDocument) ? p.defaultView || p.parentWindow : window, b ? (M = a.relatedTarget || a.toElement, b = y, M = M ? ae(M) : null, M !== null && (pl = B(M), Y = M.tag, M !== pl || Y !== 5 && Y !== 27 && Y !== 6) && (M = null)) : (b = null, M = y), b !== M)) {
            if (Y = es, A = "onMouseLeave", m = "onMouseEnter", r = "mouse", (l === "pointerout" || l === "pointerover") && (Y = us, A = "onPointerLeave", m = "onPointerEnter", r = "pointer"), pl = b == null ? p : We(b), v = M == null ? p : We(M), p = new Y(
              A,
              r + "leave",
              b,
              a,
              x
            ), p.target = pl, p.relatedTarget = v, A = null, ae(x) === y && (Y = new Y(
              m,
              r + "enter",
              M,
              a,
              x
            ), Y.target = v, Y.relatedTarget = pl, A = Y), pl = A, b && M)
              t: {
                for (Y = qh, m = b, r = M, v = 0, A = m; A; A = Y(A))
                  v++;
                A = 0;
                for (var H = r; H; H = Y(H))
                  A++;
                for (; 0 < v - A; )
                  m = Y(m), v--;
                for (; 0 < A - v; )
                  r = Y(r), A--;
                for (; v--; ) {
                  if (m === r || r !== null && m === r.alternate) {
                    Y = m;
                    break t;
                  }
                  m = Y(m), r = Y(r);
                }
                Y = null;
              }
            else Y = null;
            b !== null && Fr(
              N,
              p,
              b,
              Y,
              !1
            ), M !== null && pl !== null && Fr(
              N,
              pl,
              M,
              Y,
              !0
            );
          }
        }
        l: {
          if (p = y ? We(y) : window, b = p.nodeName && p.nodeName.toLowerCase(), b === "select" || b === "input" && p.type === "file")
            var al = hs;
          else if (rs(p))
            if (ms)
              al = k0;
            else {
              al = w0;
              var C = K0;
            }
          else
            b = p.nodeName, !b || b.toLowerCase() !== "input" || p.type !== "checkbox" && p.type !== "radio" ? y && Si(y.elementType) && (al = hs) : al = J0;
          if (al && (al = al(l, y))) {
            ds(
              N,
              al,
              a,
              x
            );
            break l;
          }
          C && C(l, p, y), l === "focusout" && y && p.type === "number" && y.memoizedProps.value != null && bi(p, "number", p.value);
        }
        switch (C = y ? We(y) : window, l) {
          case "focusin":
            (rs(C) || C.contentEditable === "true") && (re = C, ji = y, nn = null);
            break;
          case "focusout":
            nn = ji = re = null;
            break;
          case "mousedown":
            Hi = !0;
            break;
          case "contextmenu":
          case "mouseup":
          case "dragend":
            Hi = !1, xs(N, a, x);
            break;
          case "selectionchange":
            if ($0) break;
          case "keydown":
          case "keyup":
            xs(N, a, x);
        }
        var J;
        if (Di)
          l: {
            switch (l) {
              case "compositionstart":
                var I = "onCompositionStart";
                break l;
              case "compositionend":
                I = "onCompositionEnd";
                break l;
              case "compositionupdate":
                I = "onCompositionUpdate";
                break l;
            }
            I = void 0;
          }
        else
          oe ? ss(l, a) && (I = "onCompositionEnd") : l === "keydown" && a.keyCode === 229 && (I = "onCompositionStart");
        I && (is && a.locale !== "ko" && (oe || I !== "onCompositionStart" ? I === "onCompositionEnd" && oe && (J = ts()) : (fa = x, zi = "value" in fa ? fa.value : fa.textContent, oe = !0)), C = wu(y, I), 0 < C.length && (I = new ns(
          I,
          l,
          null,
          a,
          x
        ), N.push({ event: I, listeners: C }), J ? I.data = J : (J = os(a), J !== null && (I.data = J)))), (J = G0 ? X0(l, a) : Q0(l, a)) && (I = wu(y, "onBeforeInput"), 0 < I.length && (C = new ns(
          "onBeforeInput",
          "beforeinput",
          null,
          a,
          x
        ), N.push({
          event: C,
          listeners: I
        }), C.data = J)), Ch(
          N,
          l,
          y,
          a,
          x
        );
      }
      Wr(N, t);
    });
  }
  function Dn(l, t, a) {
    return {
      instance: l,
      listener: t,
      currentTarget: a
    };
  }
  function wu(l, t) {
    for (var a = t + "Capture", e = []; l !== null; ) {
      var n = l, u = n.stateNode;
      if (n = n.tag, n !== 5 && n !== 26 && n !== 27 || u === null || (n = $e(l, a), n != null && e.unshift(
        Dn(l, n, u)
      ), n = $e(l, t), n != null && e.push(
        Dn(l, n, u)
      )), l.tag === 3) return e;
      l = l.return;
    }
    return [];
  }
  function qh(l) {
    if (l === null) return null;
    do
      l = l.return;
    while (l && l.tag !== 5 && l.tag !== 27);
    return l || null;
  }
  function Fr(l, t, a, e, n) {
    for (var u = t._reactName, i = []; a !== null && a !== e; ) {
      var c = a, s = c.alternate, y = c.stateNode;
      if (c = c.tag, s !== null && s === e) break;
      c !== 5 && c !== 26 && c !== 27 || y === null || (s = y, n ? (y = $e(a, u), y != null && i.unshift(
        Dn(a, y, s)
      )) : n || (y = $e(a, u), y != null && i.push(
        Dn(a, y, s)
      ))), a = a.return;
    }
    i.length !== 0 && l.push({ event: t, listeners: i });
  }
  var Yh = /\r\n?/g, Lh = /\u0000|\uFFFD/g;
  function Ir(l) {
    return (typeof l == "string" ? l : "" + l).replace(Yh, `
`).replace(Lh, "");
  }
  function Pr(l, t) {
    return t = Ir(t), Ir(l) === t;
  }
  function yl(l, t, a, e, n, u) {
    switch (a) {
      case "children":
        typeof e == "string" ? t === "body" || t === "textarea" && e === "" || ce(l, e) : (typeof e == "number" || typeof e == "bigint") && t !== "body" && ce(l, "" + e);
        break;
      case "className":
        $n(l, "class", e);
        break;
      case "tabIndex":
        $n(l, "tabindex", e);
        break;
      case "dir":
      case "role":
      case "viewBox":
      case "width":
      case "height":
        $n(l, a, e);
        break;
      case "style":
        If(l, e, u);
        break;
      case "data":
        if (t !== "object") {
          $n(l, "data", e);
          break;
        }
      case "src":
      case "href":
        if (e === "" && (t !== "a" || a !== "href")) {
          l.removeAttribute(a);
          break;
        }
        if (e == null || typeof e == "function" || typeof e == "symbol" || typeof e == "boolean") {
          l.removeAttribute(a);
          break;
        }
        e = In("" + e), l.setAttribute(a, e);
        break;
      case "action":
      case "formAction":
        if (typeof e == "function") {
          l.setAttribute(
            a,
            "javascript:throw new Error('A React form was unexpectedly submitted. If you called form.submit() manually, consider using form.requestSubmit() instead. If you\\'re trying to use event.stopPropagation() in a submit event handler, consider also calling event.preventDefault().')"
          );
          break;
        } else
          typeof u == "function" && (a === "formAction" ? (t !== "input" && yl(l, t, "name", n.name, n, null), yl(
            l,
            t,
            "formEncType",
            n.formEncType,
            n,
            null
          ), yl(
            l,
            t,
            "formMethod",
            n.formMethod,
            n,
            null
          ), yl(
            l,
            t,
            "formTarget",
            n.formTarget,
            n,
            null
          )) : (yl(l, t, "encType", n.encType, n, null), yl(l, t, "method", n.method, n, null), yl(l, t, "target", n.target, n, null)));
        if (e == null || typeof e == "symbol" || typeof e == "boolean") {
          l.removeAttribute(a);
          break;
        }
        e = In("" + e), l.setAttribute(a, e);
        break;
      case "onClick":
        e != null && (l.onclick = Xt);
        break;
      case "onScroll":
        e != null && $("scroll", l);
        break;
      case "onScrollEnd":
        e != null && $("scrollend", l);
        break;
      case "dangerouslySetInnerHTML":
        if (e != null) {
          if (typeof e != "object" || !("__html" in e))
            throw Error(o(61));
          if (a = e.__html, a != null) {
            if (n.children != null) throw Error(o(60));
            l.innerHTML = a;
          }
        }
        break;
      case "multiple":
        l.multiple = e && typeof e != "function" && typeof e != "symbol";
        break;
      case "muted":
        l.muted = e && typeof e != "function" && typeof e != "symbol";
        break;
      case "suppressContentEditableWarning":
      case "suppressHydrationWarning":
      case "defaultValue":
      case "defaultChecked":
      case "innerHTML":
      case "ref":
        break;
      case "autoFocus":
        break;
      case "xlinkHref":
        if (e == null || typeof e == "function" || typeof e == "boolean" || typeof e == "symbol") {
          l.removeAttribute("xlink:href");
          break;
        }
        a = In("" + e), l.setAttributeNS(
          "http://www.w3.org/1999/xlink",
          "xlink:href",
          a
        );
        break;
      case "contentEditable":
      case "spellCheck":
      case "draggable":
      case "value":
      case "autoReverse":
      case "externalResourcesRequired":
      case "focusable":
      case "preserveAlpha":
        e != null && typeof e != "function" && typeof e != "symbol" ? l.setAttribute(a, "" + e) : l.removeAttribute(a);
        break;
      case "inert":
      case "allowFullScreen":
      case "async":
      case "autoPlay":
      case "controls":
      case "default":
      case "defer":
      case "disabled":
      case "disablePictureInPicture":
      case "disableRemotePlayback":
      case "formNoValidate":
      case "hidden":
      case "loop":
      case "noModule":
      case "noValidate":
      case "open":
      case "playsInline":
      case "readOnly":
      case "required":
      case "reversed":
      case "scoped":
      case "seamless":
      case "itemScope":
        e && typeof e != "function" && typeof e != "symbol" ? l.setAttribute(a, "") : l.removeAttribute(a);
        break;
      case "capture":
      case "download":
        e === !0 ? l.setAttribute(a, "") : e !== !1 && e != null && typeof e != "function" && typeof e != "symbol" ? l.setAttribute(a, e) : l.removeAttribute(a);
        break;
      case "cols":
      case "rows":
      case "size":
      case "span":
        e != null && typeof e != "function" && typeof e != "symbol" && !isNaN(e) && 1 <= e ? l.setAttribute(a, e) : l.removeAttribute(a);
        break;
      case "rowSpan":
      case "start":
        e == null || typeof e == "function" || typeof e == "symbol" || isNaN(e) ? l.removeAttribute(a) : l.setAttribute(a, e);
        break;
      case "popover":
        $("beforetoggle", l), $("toggle", l), Wn(l, "popover", e);
        break;
      case "xlinkActuate":
        Gt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:actuate",
          e
        );
        break;
      case "xlinkArcrole":
        Gt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:arcrole",
          e
        );
        break;
      case "xlinkRole":
        Gt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:role",
          e
        );
        break;
      case "xlinkShow":
        Gt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:show",
          e
        );
        break;
      case "xlinkTitle":
        Gt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:title",
          e
        );
        break;
      case "xlinkType":
        Gt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:type",
          e
        );
        break;
      case "xmlBase":
        Gt(
          l,
          "http://www.w3.org/XML/1998/namespace",
          "xml:base",
          e
        );
        break;
      case "xmlLang":
        Gt(
          l,
          "http://www.w3.org/XML/1998/namespace",
          "xml:lang",
          e
        );
        break;
      case "xmlSpace":
        Gt(
          l,
          "http://www.w3.org/XML/1998/namespace",
          "xml:space",
          e
        );
        break;
      case "is":
        Wn(l, "is", e);
        break;
      case "innerText":
      case "textContent":
        break;
      default:
        (!(2 < a.length) || a[0] !== "o" && a[0] !== "O" || a[1] !== "n" && a[1] !== "N") && (a = h0.get(a) || a, Wn(l, a, e));
    }
  }
  function cf(l, t, a, e, n, u) {
    switch (a) {
      case "style":
        If(l, e, u);
        break;
      case "dangerouslySetInnerHTML":
        if (e != null) {
          if (typeof e != "object" || !("__html" in e))
            throw Error(o(61));
          if (a = e.__html, a != null) {
            if (n.children != null) throw Error(o(60));
            l.innerHTML = a;
          }
        }
        break;
      case "children":
        typeof e == "string" ? ce(l, e) : (typeof e == "number" || typeof e == "bigint") && ce(l, "" + e);
        break;
      case "onScroll":
        e != null && $("scroll", l);
        break;
      case "onScrollEnd":
        e != null && $("scrollend", l);
        break;
      case "onClick":
        e != null && (l.onclick = Xt);
        break;
      case "suppressContentEditableWarning":
      case "suppressHydrationWarning":
      case "innerHTML":
      case "ref":
        break;
      case "innerText":
      case "textContent":
        break;
      default:
        if (!Zf.hasOwnProperty(a))
          l: {
            if (a[0] === "o" && a[1] === "n" && (n = a.endsWith("Capture"), t = a.slice(2, n ? a.length - 7 : void 0), u = l[tt] || null, u = u != null ? u[a] : null, typeof u == "function" && l.removeEventListener(t, u, n), typeof e == "function")) {
              typeof u != "function" && u !== null && (a in l ? l[a] = null : l.hasAttribute(a) && l.removeAttribute(a)), l.addEventListener(t, e, n);
              break l;
            }
            a in l ? l[a] = e : e === !0 ? l.setAttribute(a, "") : Wn(l, a, e);
          }
    }
  }
  function kl(l, t, a) {
    switch (t) {
      case "div":
      case "span":
      case "svg":
      case "path":
      case "a":
      case "g":
      case "p":
      case "li":
        break;
      case "img":
        $("error", l), $("load", l);
        var e = !1, n = !1, u;
        for (u in a)
          if (a.hasOwnProperty(u)) {
            var i = a[u];
            if (i != null)
              switch (u) {
                case "src":
                  e = !0;
                  break;
                case "srcSet":
                  n = !0;
                  break;
                case "children":
                case "dangerouslySetInnerHTML":
                  throw Error(o(137, t));
                default:
                  yl(l, t, u, i, a, null);
              }
          }
        n && yl(l, t, "srcSet", a.srcSet, a, null), e && yl(l, t, "src", a.src, a, null);
        return;
      case "input":
        $("invalid", l);
        var c = u = i = n = null, s = null, y = null;
        for (e in a)
          if (a.hasOwnProperty(e)) {
            var x = a[e];
            if (x != null)
              switch (e) {
                case "name":
                  n = x;
                  break;
                case "type":
                  i = x;
                  break;
                case "checked":
                  s = x;
                  break;
                case "defaultChecked":
                  y = x;
                  break;
                case "value":
                  u = x;
                  break;
                case "defaultValue":
                  c = x;
                  break;
                case "children":
                case "dangerouslySetInnerHTML":
                  if (x != null)
                    throw Error(o(137, t));
                  break;
                default:
                  yl(l, t, e, x, a, null);
              }
          }
        kf(
          l,
          u,
          c,
          s,
          y,
          i,
          n,
          !1
        );
        return;
      case "select":
        $("invalid", l), e = i = u = null;
        for (n in a)
          if (a.hasOwnProperty(n) && (c = a[n], c != null))
            switch (n) {
              case "value":
                u = c;
                break;
              case "defaultValue":
                i = c;
                break;
              case "multiple":
                e = c;
              default:
                yl(l, t, n, c, a, null);
            }
        t = u, a = i, l.multiple = !!e, t != null ? ie(l, !!e, t, !1) : a != null && ie(l, !!e, a, !0);
        return;
      case "textarea":
        $("invalid", l), u = n = e = null;
        for (i in a)
          if (a.hasOwnProperty(i) && (c = a[i], c != null))
            switch (i) {
              case "value":
                e = c;
                break;
              case "defaultValue":
                n = c;
                break;
              case "children":
                u = c;
                break;
              case "dangerouslySetInnerHTML":
                if (c != null) throw Error(o(91));
                break;
              default:
                yl(l, t, i, c, a, null);
            }
        $f(l, e, n, u);
        return;
      case "option":
        for (s in a)
          a.hasOwnProperty(s) && (e = a[s], e != null) && (s === "selected" ? l.selected = e && typeof e != "function" && typeof e != "symbol" : yl(l, t, s, e, a, null));
        return;
      case "dialog":
        $("beforetoggle", l), $("toggle", l), $("cancel", l), $("close", l);
        break;
      case "iframe":
      case "object":
        $("load", l);
        break;
      case "video":
      case "audio":
        for (e = 0; e < Un.length; e++)
          $(Un[e], l);
        break;
      case "image":
        $("error", l), $("load", l);
        break;
      case "details":
        $("toggle", l);
        break;
      case "embed":
      case "source":
      case "link":
        $("error", l), $("load", l);
      case "area":
      case "base":
      case "br":
      case "col":
      case "hr":
      case "keygen":
      case "meta":
      case "param":
      case "track":
      case "wbr":
      case "menuitem":
        for (y in a)
          if (a.hasOwnProperty(y) && (e = a[y], e != null))
            switch (y) {
              case "children":
              case "dangerouslySetInnerHTML":
                throw Error(o(137, t));
              default:
                yl(l, t, y, e, a, null);
            }
        return;
      default:
        if (Si(t)) {
          for (x in a)
            a.hasOwnProperty(x) && (e = a[x], e !== void 0 && cf(
              l,
              t,
              x,
              e,
              a,
              void 0
            ));
          return;
        }
    }
    for (c in a)
      a.hasOwnProperty(c) && (e = a[c], e != null && yl(l, t, c, e, a, null));
  }
  function Gh(l, t, a, e) {
    switch (t) {
      case "div":
      case "span":
      case "svg":
      case "path":
      case "a":
      case "g":
      case "p":
      case "li":
        break;
      case "input":
        var n = null, u = null, i = null, c = null, s = null, y = null, x = null;
        for (b in a) {
          var N = a[b];
          if (a.hasOwnProperty(b) && N != null)
            switch (b) {
              case "checked":
                break;
              case "value":
                break;
              case "defaultValue":
                s = N;
              default:
                e.hasOwnProperty(b) || yl(l, t, b, null, e, N);
            }
        }
        for (var p in e) {
          var b = e[p];
          if (N = a[p], e.hasOwnProperty(p) && (b != null || N != null))
            switch (p) {
              case "type":
                u = b;
                break;
              case "name":
                n = b;
                break;
              case "checked":
                y = b;
                break;
              case "defaultChecked":
                x = b;
                break;
              case "value":
                i = b;
                break;
              case "defaultValue":
                c = b;
                break;
              case "children":
              case "dangerouslySetInnerHTML":
                if (b != null)
                  throw Error(o(137, t));
                break;
              default:
                b !== N && yl(
                  l,
                  t,
                  p,
                  b,
                  e,
                  N
                );
            }
        }
        gi(
          l,
          i,
          c,
          s,
          y,
          x,
          u,
          n
        );
        return;
      case "select":
        b = i = c = p = null;
        for (u in a)
          if (s = a[u], a.hasOwnProperty(u) && s != null)
            switch (u) {
              case "value":
                break;
              case "multiple":
                b = s;
              default:
                e.hasOwnProperty(u) || yl(
                  l,
                  t,
                  u,
                  null,
                  e,
                  s
                );
            }
        for (n in e)
          if (u = e[n], s = a[n], e.hasOwnProperty(n) && (u != null || s != null))
            switch (n) {
              case "value":
                p = u;
                break;
              case "defaultValue":
                c = u;
                break;
              case "multiple":
                i = u;
              default:
                u !== s && yl(
                  l,
                  t,
                  n,
                  u,
                  e,
                  s
                );
            }
        t = c, a = i, e = b, p != null ? ie(l, !!a, p, !1) : !!e != !!a && (t != null ? ie(l, !!a, t, !0) : ie(l, !!a, a ? [] : "", !1));
        return;
      case "textarea":
        b = p = null;
        for (c in a)
          if (n = a[c], a.hasOwnProperty(c) && n != null && !e.hasOwnProperty(c))
            switch (c) {
              case "value":
                break;
              case "children":
                break;
              default:
                yl(l, t, c, null, e, n);
            }
        for (i in e)
          if (n = e[i], u = a[i], e.hasOwnProperty(i) && (n != null || u != null))
            switch (i) {
              case "value":
                p = n;
                break;
              case "defaultValue":
                b = n;
                break;
              case "children":
                break;
              case "dangerouslySetInnerHTML":
                if (n != null) throw Error(o(91));
                break;
              default:
                n !== u && yl(l, t, i, n, e, u);
            }
        Wf(l, p, b);
        return;
      case "option":
        for (var M in a)
          p = a[M], a.hasOwnProperty(M) && p != null && !e.hasOwnProperty(M) && (M === "selected" ? l.selected = !1 : yl(
            l,
            t,
            M,
            null,
            e,
            p
          ));
        for (s in e)
          p = e[s], b = a[s], e.hasOwnProperty(s) && p !== b && (p != null || b != null) && (s === "selected" ? l.selected = p && typeof p != "function" && typeof p != "symbol" : yl(
            l,
            t,
            s,
            p,
            e,
            b
          ));
        return;
      case "img":
      case "link":
      case "area":
      case "base":
      case "br":
      case "col":
      case "embed":
      case "hr":
      case "keygen":
      case "meta":
      case "param":
      case "source":
      case "track":
      case "wbr":
      case "menuitem":
        for (var Y in a)
          p = a[Y], a.hasOwnProperty(Y) && p != null && !e.hasOwnProperty(Y) && yl(l, t, Y, null, e, p);
        for (y in e)
          if (p = e[y], b = a[y], e.hasOwnProperty(y) && p !== b && (p != null || b != null))
            switch (y) {
              case "children":
              case "dangerouslySetInnerHTML":
                if (p != null)
                  throw Error(o(137, t));
                break;
              default:
                yl(
                  l,
                  t,
                  y,
                  p,
                  e,
                  b
                );
            }
        return;
      default:
        if (Si(t)) {
          for (var pl in a)
            p = a[pl], a.hasOwnProperty(pl) && p !== void 0 && !e.hasOwnProperty(pl) && cf(
              l,
              t,
              pl,
              void 0,
              e,
              p
            );
          for (x in e)
            p = e[x], b = a[x], !e.hasOwnProperty(x) || p === b || p === void 0 && b === void 0 || cf(
              l,
              t,
              x,
              p,
              e,
              b
            );
          return;
        }
    }
    for (var m in a)
      p = a[m], a.hasOwnProperty(m) && p != null && !e.hasOwnProperty(m) && yl(l, t, m, null, e, p);
    for (N in e)
      p = e[N], b = a[N], !e.hasOwnProperty(N) || p === b || p == null && b == null || yl(l, t, N, p, e, b);
  }
  function ld(l) {
    switch (l) {
      case "css":
      case "script":
      case "font":
      case "img":
      case "image":
      case "input":
      case "link":
        return !0;
      default:
        return !1;
    }
  }
  function Xh() {
    if (typeof performance.getEntriesByType == "function") {
      for (var l = 0, t = 0, a = performance.getEntriesByType("resource"), e = 0; e < a.length; e++) {
        var n = a[e], u = n.transferSize, i = n.initiatorType, c = n.duration;
        if (u && c && ld(i)) {
          for (i = 0, c = n.responseEnd, e += 1; e < a.length; e++) {
            var s = a[e], y = s.startTime;
            if (y > c) break;
            var x = s.transferSize, N = s.initiatorType;
            x && ld(N) && (s = s.responseEnd, i += x * (s < c ? 1 : (c - y) / (s - y)));
          }
          if (--e, t += 8 * (u + i) / (n.duration / 1e3), l++, 10 < l) break;
        }
      }
      if (0 < l) return t / l / 1e6;
    }
    return navigator.connection && (l = navigator.connection.downlink, typeof l == "number") ? l : 5;
  }
  var ff = null, sf = null;
  function Ju(l) {
    return l.nodeType === 9 ? l : l.ownerDocument;
  }
  function td(l) {
    switch (l) {
      case "http://www.w3.org/2000/svg":
        return 1;
      case "http://www.w3.org/1998/Math/MathML":
        return 2;
      default:
        return 0;
    }
  }
  function ad(l, t) {
    if (l === 0)
      switch (t) {
        case "svg":
          return 1;
        case "math":
          return 2;
        default:
          return 0;
      }
    return l === 1 && t === "foreignObject" ? 0 : l;
  }
  function of(l, t) {
    return l === "textarea" || l === "noscript" || typeof t.children == "string" || typeof t.children == "number" || typeof t.children == "bigint" || typeof t.dangerouslySetInnerHTML == "object" && t.dangerouslySetInnerHTML !== null && t.dangerouslySetInnerHTML.__html != null;
  }
  var rf = null;
  function Qh() {
    var l = window.event;
    return l && l.type === "popstate" ? l === rf ? !1 : (rf = l, !0) : (rf = null, !1);
  }
  var ed = typeof setTimeout == "function" ? setTimeout : void 0, Zh = typeof clearTimeout == "function" ? clearTimeout : void 0, nd = typeof Promise == "function" ? Promise : void 0, Vh = typeof queueMicrotask == "function" ? queueMicrotask : typeof nd < "u" ? function(l) {
    return nd.resolve(null).then(l).catch(Kh);
  } : ed;
  function Kh(l) {
    setTimeout(function() {
      throw l;
    });
  }
  function za(l) {
    return l === "head";
  }
  function ud(l, t) {
    var a = t, e = 0;
    do {
      var n = a.nextSibling;
      if (l.removeChild(a), n && n.nodeType === 8)
        if (a = n.data, a === "/$" || a === "/&") {
          if (e === 0) {
            l.removeChild(n), Ye(t);
            return;
          }
          e--;
        } else if (a === "$" || a === "$?" || a === "$~" || a === "$!" || a === "&")
          e++;
        else if (a === "html")
          Mn(l.ownerDocument.documentElement);
        else if (a === "head") {
          a = l.ownerDocument.head, Mn(a);
          for (var u = a.firstChild; u; ) {
            var i = u.nextSibling, c = u.nodeName;
            u[ke] || c === "SCRIPT" || c === "STYLE" || c === "LINK" && u.rel.toLowerCase() === "stylesheet" || a.removeChild(u), u = i;
          }
        } else
          a === "body" && Mn(l.ownerDocument.body);
      a = n;
    } while (a);
    Ye(t);
  }
  function id(l, t) {
    var a = l;
    l = 0;
    do {
      var e = a.nextSibling;
      if (a.nodeType === 1 ? t ? (a._stashedDisplay = a.style.display, a.style.display = "none") : (a.style.display = a._stashedDisplay || "", a.getAttribute("style") === "" && a.removeAttribute("style")) : a.nodeType === 3 && (t ? (a._stashedText = a.nodeValue, a.nodeValue = "") : a.nodeValue = a._stashedText || ""), e && e.nodeType === 8)
        if (a = e.data, a === "/$") {
          if (l === 0) break;
          l--;
        } else
          a !== "$" && a !== "$?" && a !== "$~" && a !== "$!" || l++;
      a = e;
    } while (a);
  }
  function df(l) {
    var t = l.firstChild;
    for (t && t.nodeType === 10 && (t = t.nextSibling); t; ) {
      var a = t;
      switch (t = t.nextSibling, a.nodeName) {
        case "HTML":
        case "HEAD":
        case "BODY":
          df(a), yi(a);
          continue;
        case "SCRIPT":
        case "STYLE":
          continue;
        case "LINK":
          if (a.rel.toLowerCase() === "stylesheet") continue;
      }
      l.removeChild(a);
    }
  }
  function wh(l, t, a, e) {
    for (; l.nodeType === 1; ) {
      var n = a;
      if (l.nodeName.toLowerCase() !== t.toLowerCase()) {
        if (!e && (l.nodeName !== "INPUT" || l.type !== "hidden"))
          break;
      } else if (e) {
        if (!l[ke])
          switch (t) {
            case "meta":
              if (!l.hasAttribute("itemprop")) break;
              return l;
            case "link":
              if (u = l.getAttribute("rel"), u === "stylesheet" && l.hasAttribute("data-precedence"))
                break;
              if (u !== n.rel || l.getAttribute("href") !== (n.href == null || n.href === "" ? null : n.href) || l.getAttribute("crossorigin") !== (n.crossOrigin == null ? null : n.crossOrigin) || l.getAttribute("title") !== (n.title == null ? null : n.title))
                break;
              return l;
            case "style":
              if (l.hasAttribute("data-precedence")) break;
              return l;
            case "script":
              if (u = l.getAttribute("src"), (u !== (n.src == null ? null : n.src) || l.getAttribute("type") !== (n.type == null ? null : n.type) || l.getAttribute("crossorigin") !== (n.crossOrigin == null ? null : n.crossOrigin)) && u && l.hasAttribute("async") && !l.hasAttribute("itemprop"))
                break;
              return l;
            default:
              return l;
          }
      } else if (t === "input" && l.type === "hidden") {
        var u = n.name == null ? null : "" + n.name;
        if (n.type === "hidden" && l.getAttribute("name") === u)
          return l;
      } else return l;
      if (l = Ot(l.nextSibling), l === null) break;
    }
    return null;
  }
  function Jh(l, t, a) {
    if (t === "") return null;
    for (; l.nodeType !== 3; )
      if ((l.nodeType !== 1 || l.nodeName !== "INPUT" || l.type !== "hidden") && !a || (l = Ot(l.nextSibling), l === null)) return null;
    return l;
  }
  function cd(l, t) {
    for (; l.nodeType !== 8; )
      if ((l.nodeType !== 1 || l.nodeName !== "INPUT" || l.type !== "hidden") && !t || (l = Ot(l.nextSibling), l === null)) return null;
    return l;
  }
  function hf(l) {
    return l.data === "$?" || l.data === "$~";
  }
  function mf(l) {
    return l.data === "$!" || l.data === "$?" && l.ownerDocument.readyState !== "loading";
  }
  function kh(l, t) {
    var a = l.ownerDocument;
    if (l.data === "$~") l._reactRetry = t;
    else if (l.data !== "$?" || a.readyState !== "loading")
      t();
    else {
      var e = function() {
        t(), a.removeEventListener("DOMContentLoaded", e);
      };
      a.addEventListener("DOMContentLoaded", e), l._reactRetry = e;
    }
  }
  function Ot(l) {
    for (; l != null; l = l.nextSibling) {
      var t = l.nodeType;
      if (t === 1 || t === 3) break;
      if (t === 8) {
        if (t = l.data, t === "$" || t === "$!" || t === "$?" || t === "$~" || t === "&" || t === "F!" || t === "F")
          break;
        if (t === "/$" || t === "/&") return null;
      }
    }
    return l;
  }
  var vf = null;
  function fd(l) {
    l = l.nextSibling;
    for (var t = 0; l; ) {
      if (l.nodeType === 8) {
        var a = l.data;
        if (a === "/$" || a === "/&") {
          if (t === 0)
            return Ot(l.nextSibling);
          t--;
        } else
          a !== "$" && a !== "$!" && a !== "$?" && a !== "$~" && a !== "&" || t++;
      }
      l = l.nextSibling;
    }
    return null;
  }
  function sd(l) {
    l = l.previousSibling;
    for (var t = 0; l; ) {
      if (l.nodeType === 8) {
        var a = l.data;
        if (a === "$" || a === "$!" || a === "$?" || a === "$~" || a === "&") {
          if (t === 0) return l;
          t--;
        } else a !== "/$" && a !== "/&" || t++;
      }
      l = l.previousSibling;
    }
    return null;
  }
  function od(l, t, a) {
    switch (t = Ju(a), l) {
      case "html":
        if (l = t.documentElement, !l) throw Error(o(452));
        return l;
      case "head":
        if (l = t.head, !l) throw Error(o(453));
        return l;
      case "body":
        if (l = t.body, !l) throw Error(o(454));
        return l;
      default:
        throw Error(o(451));
    }
  }
  function Mn(l) {
    for (var t = l.attributes; t.length; )
      l.removeAttributeNode(t[0]);
    yi(l);
  }
  var Ut = /* @__PURE__ */ new Map(), rd = /* @__PURE__ */ new Set();
  function ku(l) {
    return typeof l.getRootNode == "function" ? l.getRootNode() : l.nodeType === 9 ? l : l.ownerDocument;
  }
  var ea = _.d;
  _.d = {
    f: Wh,
    r: $h,
    D: Fh,
    C: Ih,
    L: Ph,
    m: lm,
    X: am,
    S: tm,
    M: em
  };
  function Wh() {
    var l = ea.f(), t = Lu();
    return l || t;
  }
  function $h(l) {
    var t = ee(l);
    t !== null && t.tag === 5 && t.type === "form" ? Oo(t) : ea.r(l);
  }
  var He = typeof document > "u" ? null : document;
  function dd(l, t, a) {
    var e = He;
    if (e && typeof t == "string" && t) {
      var n = Et(t);
      n = 'link[rel="' + l + '"][href="' + n + '"]', typeof a == "string" && (n += '[crossorigin="' + a + '"]'), rd.has(n) || (rd.add(n), l = { rel: l, crossOrigin: a, href: t }, e.querySelector(n) === null && (t = e.createElement("link"), kl(t, "link", l), Gl(t), e.head.appendChild(t)));
    }
  }
  function Fh(l) {
    ea.D(l), dd("dns-prefetch", l, null);
  }
  function Ih(l, t) {
    ea.C(l, t), dd("preconnect", l, t);
  }
  function Ph(l, t, a) {
    ea.L(l, t, a);
    var e = He;
    if (e && l && t) {
      var n = 'link[rel="preload"][as="' + Et(t) + '"]';
      t === "image" && a && a.imageSrcSet ? (n += '[imagesrcset="' + Et(
        a.imageSrcSet
      ) + '"]', typeof a.imageSizes == "string" && (n += '[imagesizes="' + Et(
        a.imageSizes
      ) + '"]')) : n += '[href="' + Et(l) + '"]';
      var u = n;
      switch (t) {
        case "style":
          u = Be(l);
          break;
        case "script":
          u = qe(l);
      }
      Ut.has(u) || (l = j(
        {
          rel: "preload",
          href: t === "image" && a && a.imageSrcSet ? void 0 : l,
          as: t
        },
        a
      ), Ut.set(u, l), e.querySelector(n) !== null || t === "style" && e.querySelector(Rn(u)) || t === "script" && e.querySelector(Cn(u)) || (t = e.createElement("link"), kl(t, "link", l), Gl(t), e.head.appendChild(t)));
    }
  }
  function lm(l, t) {
    ea.m(l, t);
    var a = He;
    if (a && l) {
      var e = t && typeof t.as == "string" ? t.as : "script", n = 'link[rel="modulepreload"][as="' + Et(e) + '"][href="' + Et(l) + '"]', u = n;
      switch (e) {
        case "audioworklet":
        case "paintworklet":
        case "serviceworker":
        case "sharedworker":
        case "worker":
        case "script":
          u = qe(l);
      }
      if (!Ut.has(u) && (l = j({ rel: "modulepreload", href: l }, t), Ut.set(u, l), a.querySelector(n) === null)) {
        switch (e) {
          case "audioworklet":
          case "paintworklet":
          case "serviceworker":
          case "sharedworker":
          case "worker":
          case "script":
            if (a.querySelector(Cn(u)))
              return;
        }
        e = a.createElement("link"), kl(e, "link", l), Gl(e), a.head.appendChild(e);
      }
    }
  }
  function tm(l, t, a) {
    ea.S(l, t, a);
    var e = He;
    if (e && l) {
      var n = ne(e).hoistableStyles, u = Be(l);
      t = t || "default";
      var i = n.get(u);
      if (!i) {
        var c = { loading: 0, preload: null };
        if (i = e.querySelector(
          Rn(u)
        ))
          c.loading = 5;
        else {
          l = j(
            { rel: "stylesheet", href: l, "data-precedence": t },
            a
          ), (a = Ut.get(u)) && yf(l, a);
          var s = i = e.createElement("link");
          Gl(s), kl(s, "link", l), s._p = new Promise(function(y, x) {
            s.onload = y, s.onerror = x;
          }), s.addEventListener("load", function() {
            c.loading |= 1;
          }), s.addEventListener("error", function() {
            c.loading |= 2;
          }), c.loading |= 4, Wu(i, t, e);
        }
        i = {
          type: "stylesheet",
          instance: i,
          count: 1,
          state: c
        }, n.set(u, i);
      }
    }
  }
  function am(l, t) {
    ea.X(l, t);
    var a = He;
    if (a && l) {
      var e = ne(a).hoistableScripts, n = qe(l), u = e.get(n);
      u || (u = a.querySelector(Cn(n)), u || (l = j({ src: l, async: !0 }, t), (t = Ut.get(n)) && pf(l, t), u = a.createElement("script"), Gl(u), kl(u, "link", l), a.head.appendChild(u)), u = {
        type: "script",
        instance: u,
        count: 1,
        state: null
      }, e.set(n, u));
    }
  }
  function em(l, t) {
    ea.M(l, t);
    var a = He;
    if (a && l) {
      var e = ne(a).hoistableScripts, n = qe(l), u = e.get(n);
      u || (u = a.querySelector(Cn(n)), u || (l = j({ src: l, async: !0, type: "module" }, t), (t = Ut.get(n)) && pf(l, t), u = a.createElement("script"), Gl(u), kl(u, "link", l), a.head.appendChild(u)), u = {
        type: "script",
        instance: u,
        count: 1,
        state: null
      }, e.set(n, u));
    }
  }
  function hd(l, t, a, e) {
    var n = (n = k.current) ? ku(n) : null;
    if (!n) throw Error(o(446));
    switch (l) {
      case "meta":
      case "title":
        return null;
      case "style":
        return typeof a.precedence == "string" && typeof a.href == "string" ? (t = Be(a.href), a = ne(
          n
        ).hoistableStyles, e = a.get(t), e || (e = {
          type: "style",
          instance: null,
          count: 0,
          state: null
        }, a.set(t, e)), e) : { type: "void", instance: null, count: 0, state: null };
      case "link":
        if (a.rel === "stylesheet" && typeof a.href == "string" && typeof a.precedence == "string") {
          l = Be(a.href);
          var u = ne(
            n
          ).hoistableStyles, i = u.get(l);
          if (i || (n = n.ownerDocument || n, i = {
            type: "stylesheet",
            instance: null,
            count: 0,
            state: { loading: 0, preload: null }
          }, u.set(l, i), (u = n.querySelector(
            Rn(l)
          )) && !u._p && (i.instance = u, i.state.loading = 5), Ut.has(l) || (a = {
            rel: "preload",
            as: "style",
            href: a.href,
            crossOrigin: a.crossOrigin,
            integrity: a.integrity,
            media: a.media,
            hrefLang: a.hrefLang,
            referrerPolicy: a.referrerPolicy
          }, Ut.set(l, a), u || nm(
            n,
            l,
            a,
            i.state
          ))), t && e === null)
            throw Error(o(528, ""));
          return i;
        }
        if (t && e !== null)
          throw Error(o(529, ""));
        return null;
      case "script":
        return t = a.async, a = a.src, typeof a == "string" && t && typeof t != "function" && typeof t != "symbol" ? (t = qe(a), a = ne(
          n
        ).hoistableScripts, e = a.get(t), e || (e = {
          type: "script",
          instance: null,
          count: 0,
          state: null
        }, a.set(t, e)), e) : { type: "void", instance: null, count: 0, state: null };
      default:
        throw Error(o(444, l));
    }
  }
  function Be(l) {
    return 'href="' + Et(l) + '"';
  }
  function Rn(l) {
    return 'link[rel="stylesheet"][' + l + "]";
  }
  function md(l) {
    return j({}, l, {
      "data-precedence": l.precedence,
      precedence: null
    });
  }
  function nm(l, t, a, e) {
    l.querySelector('link[rel="preload"][as="style"][' + t + "]") ? e.loading = 1 : (t = l.createElement("link"), e.preload = t, t.addEventListener("load", function() {
      return e.loading |= 1;
    }), t.addEventListener("error", function() {
      return e.loading |= 2;
    }), kl(t, "link", a), Gl(t), l.head.appendChild(t));
  }
  function qe(l) {
    return '[src="' + Et(l) + '"]';
  }
  function Cn(l) {
    return "script[async]" + l;
  }
  function vd(l, t, a) {
    if (t.count++, t.instance === null)
      switch (t.type) {
        case "style":
          var e = l.querySelector(
            'style[data-href~="' + Et(a.href) + '"]'
          );
          if (e)
            return t.instance = e, Gl(e), e;
          var n = j({}, a, {
            "data-href": a.href,
            "data-precedence": a.precedence,
            href: null,
            precedence: null
          });
          return e = (l.ownerDocument || l).createElement(
            "style"
          ), Gl(e), kl(e, "style", n), Wu(e, a.precedence, l), t.instance = e;
        case "stylesheet":
          n = Be(a.href);
          var u = l.querySelector(
            Rn(n)
          );
          if (u)
            return t.state.loading |= 4, t.instance = u, Gl(u), u;
          e = md(a), (n = Ut.get(n)) && yf(e, n), u = (l.ownerDocument || l).createElement("link"), Gl(u);
          var i = u;
          return i._p = new Promise(function(c, s) {
            i.onload = c, i.onerror = s;
          }), kl(u, "link", e), t.state.loading |= 4, Wu(u, a.precedence, l), t.instance = u;
        case "script":
          return u = qe(a.src), (n = l.querySelector(
            Cn(u)
          )) ? (t.instance = n, Gl(n), n) : (e = a, (n = Ut.get(u)) && (e = j({}, a), pf(e, n)), l = l.ownerDocument || l, n = l.createElement("script"), Gl(n), kl(n, "link", e), l.head.appendChild(n), t.instance = n);
        case "void":
          return null;
        default:
          throw Error(o(443, t.type));
      }
    else
      t.type === "stylesheet" && (t.state.loading & 4) === 0 && (e = t.instance, t.state.loading |= 4, Wu(e, a.precedence, l));
    return t.instance;
  }
  function Wu(l, t, a) {
    for (var e = a.querySelectorAll(
      'link[rel="stylesheet"][data-precedence],style[data-precedence]'
    ), n = e.length ? e[e.length - 1] : null, u = n, i = 0; i < e.length; i++) {
      var c = e[i];
      if (c.dataset.precedence === t) u = c;
      else if (u !== n) break;
    }
    u ? u.parentNode.insertBefore(l, u.nextSibling) : (t = a.nodeType === 9 ? a.head : a, t.insertBefore(l, t.firstChild));
  }
  function yf(l, t) {
    l.crossOrigin == null && (l.crossOrigin = t.crossOrigin), l.referrerPolicy == null && (l.referrerPolicy = t.referrerPolicy), l.title == null && (l.title = t.title);
  }
  function pf(l, t) {
    l.crossOrigin == null && (l.crossOrigin = t.crossOrigin), l.referrerPolicy == null && (l.referrerPolicy = t.referrerPolicy), l.integrity == null && (l.integrity = t.integrity);
  }
  var $u = null;
  function yd(l, t, a) {
    if ($u === null) {
      var e = /* @__PURE__ */ new Map(), n = $u = /* @__PURE__ */ new Map();
      n.set(a, e);
    } else
      n = $u, e = n.get(a), e || (e = /* @__PURE__ */ new Map(), n.set(a, e));
    if (e.has(l)) return e;
    for (e.set(l, null), a = a.getElementsByTagName(l), n = 0; n < a.length; n++) {
      var u = a[n];
      if (!(u[ke] || u[Vl] || l === "link" && u.getAttribute("rel") === "stylesheet") && u.namespaceURI !== "http://www.w3.org/2000/svg") {
        var i = u.getAttribute(t) || "";
        i = l + i;
        var c = e.get(i);
        c ? c.push(u) : e.set(i, [u]);
      }
    }
    return e;
  }
  function pd(l, t, a) {
    l = l.ownerDocument || l, l.head.insertBefore(
      a,
      t === "title" ? l.querySelector("head > title") : null
    );
  }
  function um(l, t, a) {
    if (a === 1 || t.itemProp != null) return !1;
    switch (l) {
      case "meta":
      case "title":
        return !0;
      case "style":
        if (typeof t.precedence != "string" || typeof t.href != "string" || t.href === "")
          break;
        return !0;
      case "link":
        if (typeof t.rel != "string" || typeof t.href != "string" || t.href === "" || t.onLoad || t.onError)
          break;
        return t.rel === "stylesheet" ? (l = t.disabled, typeof t.precedence == "string" && l == null) : !0;
      case "script":
        if (t.async && typeof t.async != "function" && typeof t.async != "symbol" && !t.onLoad && !t.onError && t.src && typeof t.src == "string")
          return !0;
    }
    return !1;
  }
  function gd(l) {
    return !(l.type === "stylesheet" && (l.state.loading & 3) === 0);
  }
  function im(l, t, a, e) {
    if (a.type === "stylesheet" && (typeof e.media != "string" || matchMedia(e.media).matches !== !1) && (a.state.loading & 4) === 0) {
      if (a.instance === null) {
        var n = Be(e.href), u = t.querySelector(
          Rn(n)
        );
        if (u) {
          t = u._p, t !== null && typeof t == "object" && typeof t.then == "function" && (l.count++, l = Fu.bind(l), t.then(l, l)), a.state.loading |= 4, a.instance = u, Gl(u);
          return;
        }
        u = t.ownerDocument || t, e = md(e), (n = Ut.get(n)) && yf(e, n), u = u.createElement("link"), Gl(u);
        var i = u;
        i._p = new Promise(function(c, s) {
          i.onload = c, i.onerror = s;
        }), kl(u, "link", e), a.instance = u;
      }
      l.stylesheets === null && (l.stylesheets = /* @__PURE__ */ new Map()), l.stylesheets.set(a, t), (t = a.state.preload) && (a.state.loading & 3) === 0 && (l.count++, a = Fu.bind(l), t.addEventListener("load", a), t.addEventListener("error", a));
    }
  }
  var gf = 0;
  function cm(l, t) {
    return l.stylesheets && l.count === 0 && Pu(l, l.stylesheets), 0 < l.count || 0 < l.imgCount ? function(a) {
      var e = setTimeout(function() {
        if (l.stylesheets && Pu(l, l.stylesheets), l.unsuspend) {
          var u = l.unsuspend;
          l.unsuspend = null, u();
        }
      }, 6e4 + t);
      0 < l.imgBytes && gf === 0 && (gf = 62500 * Xh());
      var n = setTimeout(
        function() {
          if (l.waitingForImages = !1, l.count === 0 && (l.stylesheets && Pu(l, l.stylesheets), l.unsuspend)) {
            var u = l.unsuspend;
            l.unsuspend = null, u();
          }
        },
        (l.imgBytes > gf ? 50 : 800) + t
      );
      return l.unsuspend = a, function() {
        l.unsuspend = null, clearTimeout(e), clearTimeout(n);
      };
    } : null;
  }
  function Fu() {
    if (this.count--, this.count === 0 && (this.imgCount === 0 || !this.waitingForImages)) {
      if (this.stylesheets) Pu(this, this.stylesheets);
      else if (this.unsuspend) {
        var l = this.unsuspend;
        this.unsuspend = null, l();
      }
    }
  }
  var Iu = null;
  function Pu(l, t) {
    l.stylesheets = null, l.unsuspend !== null && (l.count++, Iu = /* @__PURE__ */ new Map(), t.forEach(fm, l), Iu = null, Fu.call(l));
  }
  function fm(l, t) {
    if (!(t.state.loading & 4)) {
      var a = Iu.get(l);
      if (a) var e = a.get(null);
      else {
        a = /* @__PURE__ */ new Map(), Iu.set(l, a);
        for (var n = l.querySelectorAll(
          "link[data-precedence],style[data-precedence]"
        ), u = 0; u < n.length; u++) {
          var i = n[u];
          (i.nodeName === "LINK" || i.getAttribute("media") !== "not all") && (a.set(i.dataset.precedence, i), e = i);
        }
        e && a.set(null, e);
      }
      n = t.instance, i = n.getAttribute("data-precedence"), u = a.get(i) || e, u === e && a.set(null, n), a.set(i, n), this.count++, e = Fu.bind(this), n.addEventListener("load", e), n.addEventListener("error", e), u ? u.parentNode.insertBefore(n, u.nextSibling) : (l = l.nodeType === 9 ? l.head : l, l.insertBefore(n, l.firstChild)), t.state.loading |= 4;
    }
  }
  var jn = {
    $$typeof: gl,
    Provider: null,
    Consumer: null,
    _currentValue: q,
    _currentValue2: q,
    _threadCount: 0
  };
  function sm(l, t, a, e, n, u, i, c, s) {
    this.tag = 1, this.containerInfo = l, this.pingCache = this.current = this.pendingChildren = null, this.timeoutHandle = -1, this.callbackNode = this.next = this.pendingContext = this.context = this.cancelPendingCommit = null, this.callbackPriority = 0, this.expirationTimes = di(-1), this.entangledLanes = this.shellSuspendCounter = this.errorRecoveryDisabledLanes = this.expiredLanes = this.warmLanes = this.pingedLanes = this.suspendedLanes = this.pendingLanes = 0, this.entanglements = di(0), this.hiddenUpdates = di(null), this.identifierPrefix = e, this.onUncaughtError = n, this.onCaughtError = u, this.onRecoverableError = i, this.pooledCache = null, this.pooledCacheLanes = 0, this.formState = s, this.incompleteTransitions = /* @__PURE__ */ new Map();
  }
  function bd(l, t, a, e, n, u, i, c, s, y, x, N) {
    return l = new sm(
      l,
      t,
      a,
      i,
      s,
      y,
      x,
      N,
      c
    ), t = 1, u === !0 && (t |= 24), u = ht(3, null, null, t), l.current = u, u.stateNode = l, t = $i(), t.refCount++, l.pooledCache = t, t.refCount++, u.memoizedState = {
      element: e,
      isDehydrated: a,
      cache: t
    }, lc(u), l;
  }
  function Sd(l) {
    return l ? (l = me, l) : me;
  }
  function Ed(l, t, a, e, n, u) {
    n = Sd(n), e.context === null ? e.context = n : e.pendingContext = n, e = ma(t), e.payload = { element: a }, u = u === void 0 ? null : u, u !== null && (e.callback = u), a = va(l, e, t), a !== null && (ct(a, l, t), dn(a, l, t));
  }
  function xd(l, t) {
    if (l = l.memoizedState, l !== null && l.dehydrated !== null) {
      var a = l.retryLane;
      l.retryLane = a !== 0 && a < t ? a : t;
    }
  }
  function bf(l, t) {
    xd(l, t), (l = l.alternate) && xd(l, t);
  }
  function Ad(l) {
    if (l.tag === 13 || l.tag === 31) {
      var t = qa(l, 67108864);
      t !== null && ct(t, l, 67108864), bf(l, 67108864);
    }
  }
  function Td(l) {
    if (l.tag === 13 || l.tag === 31) {
      var t = gt();
      t = hi(t);
      var a = qa(l, t);
      a !== null && ct(a, l, t), bf(l, t);
    }
  }
  var li = !0;
  function om(l, t, a, e) {
    var n = E.T;
    E.T = null;
    var u = _.p;
    try {
      _.p = 2, Sf(l, t, a, e);
    } finally {
      _.p = u, E.T = n;
    }
  }
  function rm(l, t, a, e) {
    var n = E.T;
    E.T = null;
    var u = _.p;
    try {
      _.p = 8, Sf(l, t, a, e);
    } finally {
      _.p = u, E.T = n;
    }
  }
  function Sf(l, t, a, e) {
    if (li) {
      var n = Ef(e);
      if (n === null)
        uf(
          l,
          t,
          e,
          ti,
          a
        ), Nd(l, e);
      else if (hm(
        n,
        l,
        t,
        a,
        e
      ))
        e.stopPropagation();
      else if (Nd(l, e), t & 4 && -1 < dm.indexOf(l)) {
        for (; n !== null; ) {
          var u = ee(n);
          if (u !== null)
            switch (u.tag) {
              case 3:
                if (u = u.stateNode, u.current.memoizedState.isDehydrated) {
                  var i = Ra(u.pendingLanes);
                  if (i !== 0) {
                    var c = u;
                    for (c.pendingLanes |= 2, c.entangledLanes |= 2; i; ) {
                      var s = 1 << 31 - rt(i);
                      c.entanglements[1] |= s, i &= ~s;
                    }
                    Yt(u), (il & 6) === 0 && (qu = Zl() + 500, On(0));
                  }
                }
                break;
              case 31:
              case 13:
                c = qa(u, 2), c !== null && ct(c, u, 2), Lu(), bf(u, 2);
            }
          if (u = Ef(e), u === null && uf(
            l,
            t,
            e,
            ti,
            a
          ), u === n) break;
          n = u;
        }
        n !== null && e.stopPropagation();
      } else
        uf(
          l,
          t,
          e,
          null,
          a
        );
    }
  }
  function Ef(l) {
    return l = xi(l), xf(l);
  }
  var ti = null;
  function xf(l) {
    if (ti = null, l = ae(l), l !== null) {
      var t = B(l);
      if (t === null) l = null;
      else {
        var a = t.tag;
        if (a === 13) {
          if (l = X(t), l !== null) return l;
          l = null;
        } else if (a === 31) {
          if (l = cl(t), l !== null) return l;
          l = null;
        } else if (a === 3) {
          if (t.stateNode.current.memoizedState.isDehydrated)
            return t.tag === 3 ? t.stateNode.containerInfo : null;
          l = null;
        } else t !== l && (l = null);
      }
    }
    return ti = l, null;
  }
  function zd(l) {
    switch (l) {
      case "beforetoggle":
      case "cancel":
      case "click":
      case "close":
      case "contextmenu":
      case "copy":
      case "cut":
      case "auxclick":
      case "dblclick":
      case "dragend":
      case "dragstart":
      case "drop":
      case "focusin":
      case "focusout":
      case "input":
      case "invalid":
      case "keydown":
      case "keypress":
      case "keyup":
      case "mousedown":
      case "mouseup":
      case "paste":
      case "pause":
      case "play":
      case "pointercancel":
      case "pointerdown":
      case "pointerup":
      case "ratechange":
      case "reset":
      case "resize":
      case "seeked":
      case "submit":
      case "toggle":
      case "touchcancel":
      case "touchend":
      case "touchstart":
      case "volumechange":
      case "change":
      case "selectionchange":
      case "textInput":
      case "compositionstart":
      case "compositionend":
      case "compositionupdate":
      case "beforeblur":
      case "afterblur":
      case "beforeinput":
      case "blur":
      case "fullscreenchange":
      case "focus":
      case "hashchange":
      case "popstate":
      case "select":
      case "selectstart":
        return 2;
      case "drag":
      case "dragenter":
      case "dragexit":
      case "dragleave":
      case "dragover":
      case "mousemove":
      case "mouseout":
      case "mouseover":
      case "pointermove":
      case "pointerout":
      case "pointerover":
      case "scroll":
      case "touchmove":
      case "wheel":
      case "mouseenter":
      case "mouseleave":
      case "pointerenter":
      case "pointerleave":
        return 8;
      case "message":
        switch (ri()) {
          case Ve:
            return 2;
          case Zn:
            return 8;
          case Vn:
          case Id:
            return 32;
          case jf:
            return 268435456;
          default:
            return 32;
        }
      default:
        return 32;
    }
  }
  var Af = !1, Na = null, _a = null, Oa = null, Hn = /* @__PURE__ */ new Map(), Bn = /* @__PURE__ */ new Map(), Ua = [], dm = "mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset".split(
    " "
  );
  function Nd(l, t) {
    switch (l) {
      case "focusin":
      case "focusout":
        Na = null;
        break;
      case "dragenter":
      case "dragleave":
        _a = null;
        break;
      case "mouseover":
      case "mouseout":
        Oa = null;
        break;
      case "pointerover":
      case "pointerout":
        Hn.delete(t.pointerId);
        break;
      case "gotpointercapture":
      case "lostpointercapture":
        Bn.delete(t.pointerId);
    }
  }
  function qn(l, t, a, e, n, u) {
    return l === null || l.nativeEvent !== u ? (l = {
      blockedOn: t,
      domEventName: a,
      eventSystemFlags: e,
      nativeEvent: u,
      targetContainers: [n]
    }, t !== null && (t = ee(t), t !== null && Ad(t)), l) : (l.eventSystemFlags |= e, t = l.targetContainers, n !== null && t.indexOf(n) === -1 && t.push(n), l);
  }
  function hm(l, t, a, e, n) {
    switch (t) {
      case "focusin":
        return Na = qn(
          Na,
          l,
          t,
          a,
          e,
          n
        ), !0;
      case "dragenter":
        return _a = qn(
          _a,
          l,
          t,
          a,
          e,
          n
        ), !0;
      case "mouseover":
        return Oa = qn(
          Oa,
          l,
          t,
          a,
          e,
          n
        ), !0;
      case "pointerover":
        var u = n.pointerId;
        return Hn.set(
          u,
          qn(
            Hn.get(u) || null,
            l,
            t,
            a,
            e,
            n
          )
        ), !0;
      case "gotpointercapture":
        return u = n.pointerId, Bn.set(
          u,
          qn(
            Bn.get(u) || null,
            l,
            t,
            a,
            e,
            n
          )
        ), !0;
    }
    return !1;
  }
  function _d(l) {
    var t = ae(l.target);
    if (t !== null) {
      var a = B(t);
      if (a !== null) {
        if (t = a.tag, t === 13) {
          if (t = X(a), t !== null) {
            l.blockedOn = t, Gf(l.priority, function() {
              Td(a);
            });
            return;
          }
        } else if (t === 31) {
          if (t = cl(a), t !== null) {
            l.blockedOn = t, Gf(l.priority, function() {
              Td(a);
            });
            return;
          }
        } else if (t === 3 && a.stateNode.current.memoizedState.isDehydrated) {
          l.blockedOn = a.tag === 3 ? a.stateNode.containerInfo : null;
          return;
        }
      }
    }
    l.blockedOn = null;
  }
  function ai(l) {
    if (l.blockedOn !== null) return !1;
    for (var t = l.targetContainers; 0 < t.length; ) {
      var a = Ef(l.nativeEvent);
      if (a === null) {
        a = l.nativeEvent;
        var e = new a.constructor(
          a.type,
          a
        );
        Ei = e, a.target.dispatchEvent(e), Ei = null;
      } else
        return t = ee(a), t !== null && Ad(t), l.blockedOn = a, !1;
      t.shift();
    }
    return !0;
  }
  function Od(l, t, a) {
    ai(l) && a.delete(t);
  }
  function mm() {
    Af = !1, Na !== null && ai(Na) && (Na = null), _a !== null && ai(_a) && (_a = null), Oa !== null && ai(Oa) && (Oa = null), Hn.forEach(Od), Bn.forEach(Od);
  }
  function ei(l, t) {
    l.blockedOn === t && (l.blockedOn = null, Af || (Af = !0, f.unstable_scheduleCallback(
      f.unstable_NormalPriority,
      mm
    )));
  }
  var ni = null;
  function Ud(l) {
    ni !== l && (ni = l, f.unstable_scheduleCallback(
      f.unstable_NormalPriority,
      function() {
        ni === l && (ni = null);
        for (var t = 0; t < l.length; t += 3) {
          var a = l[t], e = l[t + 1], n = l[t + 2];
          if (typeof e != "function") {
            if (xf(e || a) === null)
              continue;
            break;
          }
          var u = ee(a);
          u !== null && (l.splice(t, 3), t -= 3, Sc(
            u,
            {
              pending: !0,
              data: n,
              method: a.method,
              action: e
            },
            e,
            n
          ));
        }
      }
    ));
  }
  function Ye(l) {
    function t(s) {
      return ei(s, l);
    }
    Na !== null && ei(Na, l), _a !== null && ei(_a, l), Oa !== null && ei(Oa, l), Hn.forEach(t), Bn.forEach(t);
    for (var a = 0; a < Ua.length; a++) {
      var e = Ua[a];
      e.blockedOn === l && (e.blockedOn = null);
    }
    for (; 0 < Ua.length && (a = Ua[0], a.blockedOn === null); )
      _d(a), a.blockedOn === null && Ua.shift();
    if (a = (l.ownerDocument || l).$$reactFormReplay, a != null)
      for (e = 0; e < a.length; e += 3) {
        var n = a[e], u = a[e + 1], i = n[tt] || null;
        if (typeof u == "function")
          i || Ud(a);
        else if (i) {
          var c = null;
          if (u && u.hasAttribute("formAction")) {
            if (n = u, i = u[tt] || null)
              c = i.formAction;
            else if (xf(n) !== null) continue;
          } else c = i.action;
          typeof c == "function" ? a[e + 1] = c : (a.splice(e, 3), e -= 3), Ud(a);
        }
      }
  }
  function Dd() {
    function l(u) {
      u.canIntercept && u.info === "react-transition" && u.intercept({
        handler: function() {
          return new Promise(function(i) {
            return n = i;
          });
        },
        focusReset: "manual",
        scroll: "manual"
      });
    }
    function t() {
      n !== null && (n(), n = null), e || setTimeout(a, 20);
    }
    function a() {
      if (!e && !navigation.transition) {
        var u = navigation.currentEntry;
        u && u.url != null && navigation.navigate(u.url, {
          state: u.getState(),
          info: "react-transition",
          history: "replace"
        });
      }
    }
    if (typeof navigation == "object") {
      var e = !1, n = null;
      return navigation.addEventListener("navigate", l), navigation.addEventListener("navigatesuccess", t), navigation.addEventListener("navigateerror", t), setTimeout(a, 100), function() {
        e = !0, navigation.removeEventListener("navigate", l), navigation.removeEventListener("navigatesuccess", t), navigation.removeEventListener("navigateerror", t), n !== null && (n(), n = null);
      };
    }
  }
  function Tf(l) {
    this._internalRoot = l;
  }
  ui.prototype.render = Tf.prototype.render = function(l) {
    var t = this._internalRoot;
    if (t === null) throw Error(o(409));
    var a = t.current, e = gt();
    Ed(a, e, l, t, null, null);
  }, ui.prototype.unmount = Tf.prototype.unmount = function() {
    var l = this._internalRoot;
    if (l !== null) {
      this._internalRoot = null;
      var t = l.containerInfo;
      Ed(l.current, 2, null, l, null, null), Lu(), t[te] = null;
    }
  };
  function ui(l) {
    this._internalRoot = l;
  }
  ui.prototype.unstable_scheduleHydration = function(l) {
    if (l) {
      var t = Lf();
      l = { blockedOn: null, target: l, priority: t };
      for (var a = 0; a < Ua.length && t !== 0 && t < Ua[a].priority; a++) ;
      Ua.splice(a, 0, l), a === 0 && _d(l);
    }
  };
  var Md = g.version;
  if (Md !== "19.2.3")
    throw Error(
      o(
        527,
        Md,
        "19.2.3"
      )
    );
  _.findDOMNode = function(l) {
    var t = l._reactInternals;
    if (t === void 0)
      throw typeof l.render == "function" ? Error(o(188)) : (l = Object.keys(l).join(","), Error(o(268, l)));
    return l = T(t), l = l !== null ? K(l) : null, l = l === null ? null : l.stateNode, l;
  };
  var vm = {
    bundleType: 0,
    version: "19.2.3",
    rendererPackageName: "react-dom",
    currentDispatcherRef: E,
    reconcilerVersion: "19.2.3"
  };
  if (typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ < "u") {
    var ii = __REACT_DEVTOOLS_GLOBAL_HOOK__;
    if (!ii.isDisabled && ii.supportsFiber)
      try {
        Ke = ii.inject(
          vm
        ), ot = ii;
      } catch {
      }
  }
  return Ln.createRoot = function(l, t) {
    if (!R(l)) throw Error(o(299));
    var a = !1, e = "", n = Yo, u = Lo, i = Go;
    return t != null && (t.unstable_strictMode === !0 && (a = !0), t.identifierPrefix !== void 0 && (e = t.identifierPrefix), t.onUncaughtError !== void 0 && (n = t.onUncaughtError), t.onCaughtError !== void 0 && (u = t.onCaughtError), t.onRecoverableError !== void 0 && (i = t.onRecoverableError)), t = bd(
      l,
      1,
      !1,
      null,
      null,
      a,
      e,
      null,
      n,
      u,
      i,
      Dd
    ), l[te] = t.current, nf(l), new Tf(t);
  }, Ln.hydrateRoot = function(l, t, a) {
    if (!R(l)) throw Error(o(299));
    var e = !1, n = "", u = Yo, i = Lo, c = Go, s = null;
    return a != null && (a.unstable_strictMode === !0 && (e = !0), a.identifierPrefix !== void 0 && (n = a.identifierPrefix), a.onUncaughtError !== void 0 && (u = a.onUncaughtError), a.onCaughtError !== void 0 && (i = a.onCaughtError), a.onRecoverableError !== void 0 && (c = a.onRecoverableError), a.formState !== void 0 && (s = a.formState)), t = bd(
      l,
      1,
      !0,
      t,
      a ?? null,
      e,
      n,
      s,
      u,
      i,
      c,
      Dd
    ), t.context = Sd(null), a = t.current, e = gt(), e = hi(e), n = ma(e), n.callback = null, va(a, n, e), a = e, t.current.lanes = a, Je(t, a), Yt(t), l[te] = t.current, nf(l), new ui(t);
  }, Ln.version = "19.2.3", Ln;
}
var Xd;
function zm() {
  if (Xd) return Nf.exports;
  Xd = 1;
  function f() {
    if (!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ > "u" || typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE != "function"))
      try {
        __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(f);
      } catch (g) {
        console.error(g);
      }
  }
  return f(), Nf.exports = Tm(), Nf.exports;
}
var Nm = zm(), nl = Rf();
const _m = (f) => f.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase(), Om = (f) => f.replace(
  /^([A-Z])|[\s-_]+(\w)/g,
  (g, S, o) => o ? o.toUpperCase() : S.toLowerCase()
), Qd = (f) => {
  const g = Om(f);
  return g.charAt(0).toUpperCase() + g.slice(1);
}, Vd = (...f) => f.filter((g, S, o) => !!g && g.trim() !== "" && o.indexOf(g) === S).join(" ").trim(), Um = (f) => {
  for (const g in f)
    if (g.startsWith("aria-") || g === "role" || g === "title")
      return !0;
};
var Dm = {
  xmlns: "http://www.w3.org/2000/svg",
  width: 24,
  height: 24,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round"
};
const Mm = nl.forwardRef(
  ({
    color: f = "currentColor",
    size: g = 24,
    strokeWidth: S = 2,
    absoluteStrokeWidth: o,
    className: R = "",
    children: B,
    iconNode: X,
    ...cl
  }, U) => nl.createElement(
    "svg",
    {
      ref: U,
      ...Dm,
      width: g,
      height: g,
      stroke: f,
      strokeWidth: o ? Number(S) * 24 / Number(g) : S,
      className: Vd("lucide", R),
      ...!B && !Um(cl) && { "aria-hidden": "true" },
      ...cl
    },
    [
      ...X.map(([T, K]) => nl.createElement(T, K)),
      ...Array.isArray(B) ? B : [B]
    ]
  )
);
const na = (f, g) => {
  const S = nl.forwardRef(
    ({ className: o, ...R }, B) => nl.createElement(Mm, {
      ref: B,
      iconNode: g,
      className: Vd(
        `lucide-${_m(Qd(f))}`,
        `lucide-${f}`,
        o
      ),
      ...R
    })
  );
  return S.displayName = Qd(f), S;
};
const Rm = [
  [
    "path",
    {
      d: "M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2",
      key: "169zse"
    }
  ]
], ci = na("activity", Rm);
const Cm = [
  ["path", { d: "M3 19V5", key: "rwsyhb" }],
  ["path", { d: "m13 6-6 6 6 6", key: "1yhaz7" }],
  ["path", { d: "M7 12h14", key: "uoisry" }]
], jm = na("arrow-left-to-line", Cm);
const Hm = [
  ["rect", { width: "8", height: "4", x: "8", y: "2", rx: "1", ry: "1", key: "tgr4d6" }],
  [
    "path",
    {
      d: "M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2",
      key: "116196"
    }
  ],
  ["path", { d: "M12 11h4", key: "1jrz19" }],
  ["path", { d: "M12 16h4", key: "n85exb" }],
  ["path", { d: "M8 11h.01", key: "1dfujw" }],
  ["path", { d: "M8 16h.01", key: "18s6g9" }]
], Bm = na("clipboard-list", Hm);
const qm = [
  ["path", { d: "M15 3h6v6", key: "1q9fwt" }],
  ["path", { d: "M10 14 21 3", key: "gplh6r" }],
  ["path", { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6", key: "a6xqqp" }]
], Ym = na("external-link", qm);
const Lm = [
  ["path", { d: "m9 10 3-3 3 3", key: "11gsxs" }],
  ["path", { d: "M12 13V7", key: "h0r20n" }],
  ["rect", { width: "20", height: "14", x: "2", y: "3", rx: "2", key: "48i651" }],
  ["path", { d: "M12 17v4", key: "1riwvh" }],
  ["path", { d: "M8 21h8", key: "1ev6f3" }]
], Gm = na("monitor-up", Lm);
const Xm = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }],
  ["path", { d: "M9 3v18", key: "fh3hqa" }],
  ["path", { d: "m16 15-3-3 3-3", key: "14y99z" }]
], Qm = na("panel-left-close", Xm);
const Zm = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }],
  ["path", { d: "M9 3v18", key: "fh3hqa" }],
  ["path", { d: "m14 9 3 3-3 3", key: "8010ee" }]
], Vm = na("panel-left-open", Zm);
const Km = [
  [
    "path",
    {
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "M12 8v4", key: "1got3b" }],
  ["path", { d: "M12 16h.01", key: "1drbdi" }]
], wm = na("shield-alert", Km);
const Jm = [
  ["circle", { cx: "12", cy: "8", r: "5", key: "1hypcn" }],
  ["path", { d: "M20 21a8 8 0 0 0-16 0", key: "rfgkzh" }]
], Kd = na("user-round", Jm), wd = "登录状态待确认", km = {
  IDLE: "等待开始",
  RUNNING: "正在采集",
  PAUSED: "已暂停",
  BLOCKED: "需要人工处理",
  COMPLETED: "已完成",
  CANCELLED: "已取消"
}, Wm = {
  SEARCH: "搜索条件",
  RESULTS: "读取候选",
  PROFILE_ENTRY: "进入人物资料",
  PROFILE_SECTION: "读取人物资料",
  COMPANY: "读取公司资料",
  COMMIT: "保存联系人",
  ADVANCE: "准备下一位"
}, $m = {
  START: "填写条件并开始",
  CONTINUE: "继续采集",
  PROFILE: "读取当前人物",
  RESULTS: "返回候选列表",
  RERUN_CURRENT: "从当前人物主页重新执行",
  USER_REVIEW: "请检查右侧页面后人工处理",
  RESULTS_CONTEXT: "查看采集结果"
};
function Jd(f, { hasController: g = !1 } = {}) {
  const S = Pl(f.task) ? f.task : Pl(f.job) ? f.job : {}, o = Pl(f.browser) ? f.browser : {}, R = dl(f.executionMode) ?? "PREVIEW_READONLY", B = Pl(f.browserBridge) ? f.browserBridge : {}, X = Pl(f.counts) ? f.counts : S, cl = Gn(X.target ?? X.total), U = Pm({
    total: cl,
    completed: Gn(X.completed),
    failed: Gn(X.failed),
    needsHuman: Gn(X.blocked ?? X.needsHuman)
  }), T = dl(f.status ?? S.status) ?? "IDLE", K = Pl(f.currentContact) ? f.currentContact : null, j = dl(f.taskId ?? S.taskId);
  return {
    bridge: B,
    bridgeMode: R === "BROWSER_BRIDGE",
    bridgeAuthenticated: dl(B.status) === "AUTHENTICATED",
    account: lv(Pl(f.account) ? f.account : null, o),
    browser: o,
    counts: X,
    total: cl,
    progress: U,
    fields: av(
      Pl(f.currentRecord) ? f.currentRecord : null,
      Array.isArray(f.currentEvidence) ? f.currentEvidence : []
    ),
    recent: nv(Array.isArray(f.recentResults) ? f.recentResults.filter(Pl) : []),
    status: T,
    statusLabel: km[T] ?? T,
    phaseLabel: Wm[dl(f.phase ?? S.phase) ?? ""] ?? "等待开始",
    operator: dl(f.currentOperatorLabel) ?? "等待下一步",
    controlled: R === "ELECTRON_CONTROLLED" && g,
    availability: Pl(f.controlAvailability) ? f.controlAvailability : {},
    taskId: j,
    epoch: Gn(f.epoch ?? S.epoch),
    needsHuman: T === "BLOCKED" || o.needsHuman === !0 || U.needsHuman > 0,
    contactName: j ? (K && dl(K.fullName)) ?? "当前联系人" : "等待开始",
    blockedReason: dl(f.blockedReason ?? S.blockedReason),
    nextStepLabel: $m[dl(f.safeNextStep ?? S.safeNextStep) ?? ""] ?? "请人工确认"
  };
}
function Fm(f) {
  return {
    UNPAIRED: "尚未连接",
    PAIRING: "正在配对",
    WAITING_FOR_LOGIN: "等待你登录",
    SECURITY_CHECK: "等待你完成安全验证",
    UNKNOWN: "页面状态待确认"
  }[f] ?? "等待连接";
}
const Im = [
  ["fullName", "联系人姓名"],
  ["title", "当前职位"],
  ["companyName", "所属公司"],
  ["linkedinUrl", "LinkedIn 主页"],
  ["sourceUrl", "采集来源"],
  ["collectedAt", "采集时间"]
];
function Pm(f) {
  const g = fi(f.completed), S = fi(f.failed), o = fi(f.needsHuman), R = fi(f.total), B = g + S, X = R === 0 ? 0 : Math.min(100, Math.max(0, Math.round(B / R * 100)));
  return { processed: B, pending: Math.max(0, R - B), percent: X, needsHuman: o };
}
function lv(f, g) {
  const S = g.status === "已登录", o = g.status === wd;
  return !f || !S ? {
    name: S ? "正在读取账号资料" : o ? "登录状态待确认" : "尚未登录",
    role: S ? "等待资料页返回" : o ? "当前页面无法判定，请打开领英首页或个人主页" : "请在右侧登录 LinkedIn",
    company: null,
    location: null,
    observedAt: null,
    avatarAvailable: !1,
    avatarUrl: null
  } : {
    name: dl(f.fullName) ?? "账号资料未返回",
    role: dl(f.title) ? `资料声明职位：${dl(f.title)}` : dl(f.headline) ?? "职位尚未声明",
    company: dl(f.companyName) ? `资料声明公司：${dl(f.companyName)}` : null,
    location: dl(f.location),
    observedAt: dl(f.observedAt),
    avatarAvailable: f.avatarAvailable === !0,
    avatarUrl: tv(f.avatarUrl)
  };
}
function tv(f) {
  const g = dl(f);
  if (!g) return null;
  try {
    const S = new URL(g);
    return S.protocol !== "https:" ? null : /^(?:[^.]+\.)*licdn\.(?:com|cn)$/u.test(S.hostname) ? S.href : null;
  } catch {
    return null;
  }
}
function av(f, g = []) {
  const S = ev(f), o = Pl(S?.fieldStates) ? S.fieldStates : null, R = g.length > 0 ? g : Array.isArray(f?.evidence) ? f.evidence : [];
  return Im.map(([B, X]) => {
    const cl = dl(S?.[B]), U = R.find((T) => Pl(T) && T.field === B);
    return {
      key: B,
      name: X,
      value: cl,
      valueLabel: cl ?? "尚未获取",
      status: dl(o?.[B]) ?? "等待获取",
      evidence: Pl(U) ? dl(U.excerpt) : null
    };
  });
}
function ev(f) {
  if (!f) return null;
  if (!Pl(f.identity)) return f;
  const g = Array.isArray(f.currentRoles) ? f.currentRoles.filter(Pl) : [], S = g.length === 1 ? g[0] : null;
  return {
    fullName: f.identity.fullName ?? null,
    title: S?.title ?? null,
    companyName: S?.companyName ?? null,
    linkedinUrl: f.canonicalProfileUrl ?? null,
    sourceUrl: f.canonicalProfileUrl ?? null,
    collectedAt: f.observedAt ?? null,
    fieldStates: g.length > 1 ? { title: "未知", companyName: "未知" } : f.fieldStates,
    evidence: f.evidence
  };
}
function nv(f) {
  return f.map((g, S) => ({
    recordId: dl(g.recordId) ?? `record-${S}`,
    name: dl(g.fullName) ?? "未命名联系人",
    title: dl(g.title) ?? "职位尚未获取",
    company: dl(g.companyName) ?? "公司尚未获取",
    linkedinUrl: dl(g.linkedinUrl),
    sourceUrl: dl(g.sourceUrl),
    collectedAt: dl(g.collectedAt),
    status: dl(g.status) ?? "状态未知"
  }));
}
function dl(f) {
  return typeof f == "string" && f.trim() !== "" ? f : null;
}
function Pl(f) {
  return f !== null && typeof f == "object" && !Array.isArray(f);
}
function fi(f) {
  return Number.isFinite(f) && f >= 0 ? f : 0;
}
function Gn(f) {
  return typeof f == "number" && Number.isFinite(f) && f >= 0 ? f : 0;
}
const uv = [
  ["PERSON_BASIC", "基础资料"],
  ["ABOUT", "简介"],
  ["EXPERIENCE", "经历"],
  ["EDUCATION", "教育"],
  ["SKILLS", "技能"],
  ["CONTACTS", "联系方式"],
  ["ACTIVITIES", "近期动态"],
  ["COMPANY_OVERVIEW", "公司概览"]
], iv = ["5", "10", "20"], cv = ["5", "10", "20"], fv = "正在读取账号资料", sv = "账号资料未返回";
function ov(f) {
  return f.observedAt ? `/api/account/avatar?v=${encodeURIComponent(f.observedAt)}` : null;
}
function rv({
  state: f,
  controller: g,
  liveControls: S = null,
  liveLog: o = [],
  statusLabelOverride: R = null,
  view: B,
  focusLogin: X = !1,
  onFocusLogin: cl,
  onExitFocus: U,
  eyebrow: T = "领英 · 本地采集",
  avatarSrc: K = ov,
  readonlyNote: j = "仅桌面应用可执行采集；当前为本机只读预览。",
  showFocusControls: hl = !0,
  roundSearchLabel: ql = null
}) {
  const Nl = B ?? Jd(
    f.runtime,
    { hasController: g !== null }
  ), { account: ul, browser: ft, counts: Dl, total: Dt, progress: gl, fields: Ql, recent: Tl, status: ll, statusLabel: L, phaseLabel: _l, operator: lt, controlled: $l, availability: Yl, taskId: zl, epoch: bt, needsHuman: st } = Nl, V = S !== null, [E, _] = nl.useState(""), [q, fl] = nl.useState(""), [sl, d] = nl.useState(""), [z, O] = nl.useState("5"), [D, Q] = nl.useState("3"), [k, tl] = nl.useState(["PERSON_BASIC", "EXPERIENCE"]), [xl, ml] = nl.useState(!1), [ua, Fa] = nl.useState(!1), Ma = si(Dl.completed), Ia = si(Dl.failed), Mt = Dt, Pa = Mt === 0 ? 0 : Math.min(100, Math.round(Ma / Mt * 100)), le = ll === "COMPLETED" || ll === "CANCELLED", oi = V && ul.name === fv, Qn = V && ul.role === "职位尚未声明" ? "——" : ul.role, Xe = V && ul.name === sv ? "已登录" : ul.name, Lt = nl.useMemo(() => S ? { start: S.canStart, pause: !1, rerun: !1, end: !1 } : {
    start: $l && Yl.startTask !== !1 && ll === "IDLE" && E.trim().length > 0,
    pause: $l && Yl.pauseAndTakeOver !== !1 && ll === "RUNNING" && zl !== null,
    rerun: $l && Yl.rerunCurrent !== !1 && ll === "PAUSED" && zl !== null,
    end: $l && Yl.endTask !== !1 && ll === "RUNNING" && zl !== null
  }, [Yl, $l, zl, E, ll, S]);
  async function Qe(G) {
    if (G.preventDefault(), !!Lt.start) {
      if (S) {
        ml(!0);
        try {
          await S.onStart(Number(z), E.trim());
        } finally {
          ml(!1);
        }
        return;
      }
      if (g) {
        ml(!0);
        try {
          await g.startTask({
            requestNonce: `renderer-${Date.now()}-${Math.random().toString(36).slice(2)}`,
            search: { keyword: E.trim(), title: q.trim(), location: sl.trim() },
            scope: [...k].sort(),
            targetCount: Number(z),
            activityLimit: Number(D)
          });
        } finally {
          ml(!1);
        }
      }
    }
  }
  async function Ze(G) {
    if (!(!g || !zl || xl) && !(G === "endTask" && typeof window.confirm == "function" && !window.confirm("确认结束当前采集任务？已保存的联系人会保留。"))) {
      ml(!0);
      try {
        await g[G]({ taskId: zl, expectedEpoch: bt });
      } finally {
        ml(!1);
      }
    }
  }
  return /* @__PURE__ */ h.jsxs("aside", { className: "guided-panel", "aria-label": "采集任务面板", children: [
    /* @__PURE__ */ h.jsx("header", { className: "panel-header collection-header", children: /* @__PURE__ */ h.jsxs("div", { className: "panel-header-title-row", children: [
      /* @__PURE__ */ h.jsxs("div", { children: [
        /* @__PURE__ */ h.jsx("span", { className: "eyebrow", children: T }),
        /* @__PURE__ */ h.jsx("h1", { children: "领英采集工作台" }),
        /* @__PURE__ */ h.jsx("h2", { className: "sr-only", children: "AI 实时采集" })
      ] }),
      /* @__PURE__ */ h.jsxs("div", { className: "header-actions", children: [
        hl && (X ? /* @__PURE__ */ h.jsx("button", { type: "button", className: "focus-exit", onClick: U, children: "退出专注" }) : /* @__PURE__ */ h.jsx("button", { type: "button", className: "focus-login", onClick: cl, children: "专注登录/验证" })),
        /* @__PURE__ */ h.jsx("span", { className: `collection-status${le ? " is-done" : ""}`, children: R ?? L })
      ] })
    ] }) }),
    /* @__PURE__ */ h.jsxs("div", { className: "collection-panel-body", children: [
      X && /* @__PURE__ */ h.jsx("p", { className: "focus-note", children: "Google/Apple 可能要求额外安全验证；如系统凭据不可用，请使用页面提供的其它方式或 LinkedIn 邮箱密码。应用不会代替你点击或输入验证码。" }),
      /* @__PURE__ */ h.jsxs("form", { className: "collection-card task-card collection-form", onSubmit: Qe, "aria-label": "采集条件", children: [
        /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
          /* @__PURE__ */ h.jsx(Bm, { size: 16 }),
          /* @__PURE__ */ h.jsx("span", { children: "采集条件" })
        ] }),
        !V && /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
          "关键词 *",
          /* @__PURE__ */ h.jsx("input", { "aria-label": "关键词", value: E, onChange: (G) => _(G.target.value), placeholder: "例如：工业自动化" })
        ] }),
        !V && /* @__PURE__ */ h.jsxs("div", { className: "collection-field-row", children: [
          /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
            "职位",
            /* @__PURE__ */ h.jsx("input", { "aria-label": "职位", value: q, onChange: (G) => fl(G.target.value) })
          ] }),
          /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
            "地区",
            /* @__PURE__ */ h.jsx("input", { "aria-label": "地区", value: sl, onChange: (G) => d(G.target.value) })
          ] })
        ] }),
        V && /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
          "关键词（可选）",
          /* @__PURE__ */ h.jsx("input", { "aria-label": "关键词", value: E, onChange: (G) => _(G.target.value), placeholder: "留空则采集当前页面已经搜好的结果" })
        ] }),
        V && /* @__PURE__ */ h.jsx("p", { className: "readonly-note", children: "填了关键词，点开始会自动帮你跳转到领英搜索结果页再采集；留空则维持现状，采集你已经在右侧页面搜过的结果。职位、地区暂不支持，可以写进关键词里。" }),
        /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
          "目标数量",
          /* @__PURE__ */ h.jsx("select", { "aria-label": "目标数量", value: z, onChange: (G) => O(G.target.value), children: (V ? iv : cv).map((G) => /* @__PURE__ */ h.jsxs("option", { value: G, children: [
            G,
            " 位"
          ] }, G)) })
        ] }),
        !V && /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
          "动态读取上限",
          /* @__PURE__ */ h.jsxs("select", { "aria-label": "动态读取上限", value: D, onChange: (G) => Q(G.target.value), children: [
            /* @__PURE__ */ h.jsx("option", { value: "0", children: "0 条" }),
            /* @__PURE__ */ h.jsx("option", { value: "3", children: "3 条" }),
            /* @__PURE__ */ h.jsx("option", { value: "5", children: "5 条" })
          ] })
        ] }),
        V ? /* @__PURE__ */ h.jsxs("fieldset", { className: "scope-fieldset", children: [
          /* @__PURE__ */ h.jsx("legend", { children: "采集内容" }),
          /* @__PURE__ */ h.jsx("p", { className: "scope-full-note", children: "全量采集：基础资料、经历、简介、教育、技能、联系方式（仅页面明确展示的）、近期动态、关注者数、头像，以及页面上出现的其余全部公开模块。读不到的字段如实留空，不猜测。" })
        ] }) : /* @__PURE__ */ h.jsxs("fieldset", { className: "scope-fieldset", children: [
          /* @__PURE__ */ h.jsx("legend", { children: "采集内容" }),
          uv.map(([G, Zl]) => /* @__PURE__ */ h.jsxs("label", { children: [
            /* @__PURE__ */ h.jsx(
              "input",
              {
                type: "checkbox",
                checked: k.includes(G),
                onChange: (ri) => tl((Ve) => ri.target.checked ? [...Ve, G] : Ve.filter((Zn) => Zn !== G))
              }
            ),
            Zl
          ] }, G))
        ] }),
        /* @__PURE__ */ h.jsx("button", { className: "start-collection-button", type: "submit", disabled: !Lt.start || xl, children: "开始采集" }),
        !$l && !S && /* @__PURE__ */ h.jsx("p", { className: "readonly-note", children: j })
      ] }),
      /* @__PURE__ */ h.jsxs("section", { className: "collection-card account-card", "aria-labelledby": "account-title", children: [
        /* @__PURE__ */ h.jsx(dv, { account: ul, avatarSrc: K }),
        /* @__PURE__ */ h.jsxs("div", { className: "account-copy", children: [
          /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
            /* @__PURE__ */ h.jsx(Kd, { size: 15 }),
            /* @__PURE__ */ h.jsx("span", { children: "当前登录账号" })
          ] }),
          oi ? /* @__PURE__ */ h.jsxs(h.Fragment, { children: [
            /* @__PURE__ */ h.jsx("h2", { id: "account-title", children: "账号资料暂时读不到" }),
            /* @__PURE__ */ h.jsx("p", { children: "这个页面的导航里没有指向你本人主页的链接，暂时解析不出姓名与头像；不影响下方的采集功能。" }),
            /* @__PURE__ */ h.jsx("p", { children: "打开你自己的 LinkedIn 主页可以让这里补上资料。" })
          ] }) : /* @__PURE__ */ h.jsxs(h.Fragment, { children: [
            /* @__PURE__ */ h.jsx("h2", { id: "account-title", children: Xe }),
            /* @__PURE__ */ h.jsx("p", { children: Qn }),
            ul.company && /* @__PURE__ */ h.jsx("p", { children: ul.company }),
            ul.location && /* @__PURE__ */ h.jsx("p", { children: ul.location }),
            ul.observedAt && /* @__PURE__ */ h.jsxs("time", { className: "account-observed", dateTime: ul.observedAt, children: [
              "观察于 ",
              vv(ul.observedAt)
            ] })
          ] })
        ] }),
        /* @__PURE__ */ h.jsx("span", { className: "browser-state", children: kd(ft.status) ?? "等待登录" }),
        st && /* @__PURE__ */ h.jsxs("span", { className: "human-alert", children: [
          /* @__PURE__ */ h.jsx(wm, { size: 13 }),
          "请人工处理"
        ] })
      ] }),
      /* @__PURE__ */ h.jsxs("section", { className: "collection-card task-status-card", "aria-labelledby": "status-title", children: [
        /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
          /* @__PURE__ */ h.jsx(ci, { size: 15 }),
          /* @__PURE__ */ h.jsx("span", { children: "任务状态" })
        ] }),
        /* @__PURE__ */ h.jsx("h2", { id: "status-title", children: Nl.contactName }),
        /* @__PURE__ */ h.jsxs("p", { className: "current-action", children: [
          lt,
          " · ",
          _l
        ] }),
        le ? /* @__PURE__ */ h.jsxs("p", { className: "safe-next-step", children: [
          "已结束：",
          si(Dl.completed),
          " 已完成 / ",
          si(Dl.failed),
          " 失败，可在下方查看结果"
        ] }) : /* @__PURE__ */ h.jsxs("p", { className: "safe-next-step", children: [
          "下一步：",
          Nl.nextStepLabel
        ] }),
        ql && /* @__PURE__ */ h.jsxs("p", { className: "round-search-label", children: [
          "本轮搜索条件：",
          ql
        ] }),
        /* @__PURE__ */ h.jsx("progress", { max: 100, value: Pa, "aria-label": "采集进度" }),
        /* @__PURE__ */ h.jsxs("div", { className: "progress-meta", children: [
          /* @__PURE__ */ h.jsxs("span", { children: [
            Ma,
            " / ",
            Mt,
            " 位",
            Ia > 0 ? ` · 另有 ${Ia} 次失败` : ""
          ] }),
          /* @__PURE__ */ h.jsxs("span", { children: [
            Pa,
            "%"
          ] })
        ] }),
        /* @__PURE__ */ h.jsxs("div", { className: "summary-grid", "aria-label": "采集统计", children: [
          /* @__PURE__ */ h.jsxs("div", { children: [
            /* @__PURE__ */ h.jsx("strong", { children: Ma }),
            /* @__PURE__ */ h.jsx("span", { children: "已完成" })
          ] }),
          /* @__PURE__ */ h.jsxs("div", { children: [
            /* @__PURE__ */ h.jsx("strong", { children: Ia }),
            /* @__PURE__ */ h.jsx("span", { children: "失败" })
          ] }),
          /* @__PURE__ */ h.jsxs("div", { children: [
            /* @__PURE__ */ h.jsx("strong", { children: gl.needsHuman }),
            /* @__PURE__ */ h.jsx("span", { children: "人工处理" })
          ] })
        ] }),
        Nl.blockedReason && /* @__PURE__ */ h.jsx("p", { className: "blocked-reason", children: Nl.blockedReason })
      ] }),
      /* @__PURE__ */ h.jsxs("section", { className: "collection-card fields-card", "aria-labelledby": "field-title", children: [
        /* @__PURE__ */ h.jsxs("div", { className: "section-heading compact", children: [
          /* @__PURE__ */ h.jsxs("div", { children: [
            /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
              /* @__PURE__ */ h.jsx(ci, { size: 15 }),
              /* @__PURE__ */ h.jsx("span", { children: "资料字段" })
            ] }),
            /* @__PURE__ */ h.jsx("h2", { id: "field-title", children: "字段与证据" })
          ] }),
          /* @__PURE__ */ h.jsx("span", { className: "field-note", children: "「尚未获取」不代表信息不存在，只是还没读到" })
        ] }),
        /* @__PURE__ */ h.jsx("div", { className: "field-list", "aria-live": "polite", children: Ql.map((G) => /* @__PURE__ */ h.jsxs("article", { className: "field-row", children: [
          /* @__PURE__ */ h.jsxs("div", { className: "field-content", children: [
            /* @__PURE__ */ h.jsx("span", { className: "field-name", children: G.name }),
            /* @__PURE__ */ h.jsx("strong", { className: G.value ? void 0 : "muted", children: G.valueLabel })
          ] }),
          /* @__PURE__ */ h.jsxs("div", { className: "field-meta", children: [
            /* @__PURE__ */ h.jsx("span", { className: "field-status", children: G.status }),
            G.evidence && /* @__PURE__ */ h.jsx("small", { children: G.evidence })
          ] })
        ] }, G.key)) })
      ] }),
      /* @__PURE__ */ h.jsxs("section", { className: "collection-card controls-card", "aria-label": "任务控制", children: [
        /* @__PURE__ */ h.jsx("div", { className: "control-row", children: S ? /* @__PURE__ */ h.jsxs(h.Fragment, { children: [
          /* @__PURE__ */ h.jsx("button", { type: "button", onClick: () => {
            S.onPause();
          }, disabled: !S.canPause || xl, children: "暂停" }),
          /* @__PURE__ */ h.jsx("button", { type: "button", onClick: () => {
            S.onResume();
          }, disabled: !S.canResume || xl, children: "继续" }),
          /* @__PURE__ */ h.jsx("button", { type: "button", className: "danger-control", onClick: () => {
            S.onStop();
          }, disabled: !S.canStop || xl, children: "停止" })
        ] }) : /* @__PURE__ */ h.jsxs(h.Fragment, { children: [
          /* @__PURE__ */ h.jsx("button", { type: "button", onClick: () => {
            Ze("pauseAndTakeOver");
          }, disabled: !Lt.pause || xl, children: "暂停并接管" }),
          /* @__PURE__ */ h.jsx("button", { type: "button", onClick: () => {
            Ze("rerunCurrent");
          }, disabled: !Lt.rerun || xl, children: "从当前人物重新执行" }),
          /* @__PURE__ */ h.jsx("button", { type: "button", className: "danger-control", onClick: () => {
            Ze("endTask");
          }, disabled: !Lt.end || xl, children: "结束任务" })
        ] }) }),
        ll === "PAUSED" && !S && /* @__PURE__ */ h.jsx("p", { className: "control-hint", children: "右侧页面已交给你；重新执行会从当前人物的规范主页开始。" }),
        S && ll === "PAUSED" && /* @__PURE__ */ h.jsx("p", { className: "control-hint", children: "已在当前动作边界暂停；点「继续」从断点接着采。" })
      ] }),
      S && /* @__PURE__ */ h.jsxs("section", { className: "collection-card log-card", "aria-labelledby": "log-title", children: [
        /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
          /* @__PURE__ */ h.jsx(ci, { size: 15 }),
          /* @__PURE__ */ h.jsx("span", { children: "执行过程" })
        ] }),
        /* @__PURE__ */ h.jsx("h2", { id: "log-title", children: "执行日志" }),
        /* @__PURE__ */ h.jsx("div", { className: "execution-log", "aria-live": "polite", "aria-label": "执行日志列表", children: o.length === 0 ? /* @__PURE__ */ h.jsx("p", { className: "empty-state", children: "开始采集后，每一步都会显示在这里。" }) : o.slice(0, 12).map((G, Zl) => /* @__PURE__ */ h.jsxs("article", { className: "log-row", children: [
          /* @__PURE__ */ h.jsx("span", { className: "log-time", children: mv(G.at) }),
          /* @__PURE__ */ h.jsx("span", { className: "log-note", children: G.note ?? G.step ?? "—" }),
          /* @__PURE__ */ h.jsx("span", { className: "log-status", children: G.status ?? "" })
        ] }, `${G.at}-${Zl}`)) })
      ] }),
      /* @__PURE__ */ h.jsxs("section", { className: "collection-card recent-card", "aria-labelledby": "recent-title", children: [
        /* @__PURE__ */ h.jsxs("div", { className: "section-heading compact", children: [
          /* @__PURE__ */ h.jsxs("div", { children: [
            /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
              /* @__PURE__ */ h.jsx(ci, { size: 15 }),
              /* @__PURE__ */ h.jsx("span", { children: "本次任务" })
            ] }),
            /* @__PURE__ */ h.jsx("h2", { id: "recent-title", children: "最近结果" })
          ] }),
          Tl.length > 8 && /* @__PURE__ */ h.jsx("button", { type: "button", className: "view-all-button", onClick: () => Fa((G) => !G), children: ua ? "收起" : `查看全部（${Tl.length}）` })
        ] }),
        /* @__PURE__ */ h.jsx("div", { className: "recent-results", "aria-live": "polite", children: Tl.length === 0 ? /* @__PURE__ */ h.jsx("p", { className: "empty-state", children: "完成采集后，结果会显示在这里。" }) : (ua ? Tl : Tl.slice(0, 8)).map((G) => /* @__PURE__ */ h.jsxs("article", { className: "result-row", children: [
          /* @__PURE__ */ h.jsxs("div", { children: [
            /* @__PURE__ */ h.jsx("strong", { children: G.name }),
            /* @__PURE__ */ h.jsx("span", { children: G.company })
          ] }),
          /* @__PURE__ */ h.jsx("span", { className: "result-status", children: G.status })
        ] }, G.recordId)) })
      ] })
    ] })
  ] });
}
function dv({ account: f, avatarSrc: g }) {
  const S = f.avatarAvailable ? g(f) : null, [o, R] = nl.useState(!1);
  return nl.useEffect(() => {
    R(!1);
  }, [S]), !S || o ? /* @__PURE__ */ h.jsx("div", { className: "account-avatar-fallback", children: /* @__PURE__ */ h.jsx(Kd, { size: 20 }) }) : /* @__PURE__ */ h.jsx(
    "img",
    {
      className: "account-avatar",
      src: S,
      alt: "当前登录账号头像",
      loading: "eager",
      onError: () => R(!0)
    }
  );
}
function hv({
  bridge: f,
  copy: g,
  onBeginLogin: S,
  onFocusBrowser: o,
  disabled: R = !1,
  unavailableNote: B,
  eyebrow: X = "领英 · 系统浏览器",
  statusLabel: cl
}) {
  const U = kd(f.status) ?? "UNPAIRED";
  return /* @__PURE__ */ h.jsxs("aside", { className: "guided-panel", "aria-label": "采集任务面板", children: [
    /* @__PURE__ */ h.jsx("header", { className: "panel-header collection-header", children: /* @__PURE__ */ h.jsxs("div", { className: "panel-header-title-row", children: [
      /* @__PURE__ */ h.jsxs("div", { children: [
        /* @__PURE__ */ h.jsx("span", { className: "eyebrow", children: X }),
        /* @__PURE__ */ h.jsx("h1", { children: "领英采集工作台" })
      ] }),
      /* @__PURE__ */ h.jsx("div", { className: "header-actions", children: /* @__PURE__ */ h.jsx("span", { className: "collection-status", children: cl ?? Fm(U) }) })
    ] }) }),
    /* @__PURE__ */ h.jsx("div", { className: "collection-panel-body login-assistant-body", children: /* @__PURE__ */ h.jsxs("section", { className: "collection-card task-card login-assistant-card", "aria-labelledby": "browser-login-title", children: [
      /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
        /* @__PURE__ */ h.jsx(Gm, { size: 16 }),
        /* @__PURE__ */ h.jsx("span", { children: "登录助手" })
      ] }),
      /* @__PURE__ */ h.jsx("h2", { id: "browser-login-title", children: g.heading }),
      /* @__PURE__ */ h.jsx("p", { children: g.description }),
      /* @__PURE__ */ h.jsx("ol", { className: "login-steps", children: g.steps.map((T) => /* @__PURE__ */ h.jsx("li", { children: T }, T)) }),
      g.primaryLabel && /* @__PURE__ */ h.jsx("button", { type: "button", className: "start-collection-button", onClick: S, disabled: R, children: g.primaryLabel }),
      g.secondaryLabel && /* @__PURE__ */ h.jsx("button", { type: "button", className: "secondary-browser-button", onClick: o, disabled: R, children: g.secondaryLabel }),
      B && /* @__PURE__ */ h.jsx("p", { className: "readonly-note", children: B })
    ] }) })
  ] });
}
function mv(f) {
  const g = new Date(f);
  if (Number.isNaN(g.getTime())) return "--:--:--";
  const S = (o) => String(o).padStart(2, "0");
  return `${S(g.getHours())}:${S(g.getMinutes())}:${S(g.getSeconds())}`;
}
function kd(f) {
  return typeof f == "string" && f.trim() !== "" ? f : null;
}
function si(f) {
  return typeof f == "number" && Number.isFinite(f) && f >= 0 ? f : 0;
}
function vv(f) {
  const g = new Date(f);
  if (Number.isNaN(g.getTime())) return "时间未知";
  const S = (o) => String(o).padStart(2, "0");
  return `${S(g.getMonth() + 1)}/${S(g.getDate())} ${S(g.getHours())}:${S(g.getMinutes())}`;
}
const Cf = {
  status: "IDLE",
  currentStep: null,
  currentStepLabel: null,
  currentProfileUrl: null,
  counts: { target: 0, completed: 0, failed: 0, blocked: 0 },
  blockedReason: null,
  blockedLabel: null,
  notice: null,
  quota: { used: 0, limit: 0 },
  records: [],
  log: []
};
function yv(f = globalThis) {
  const g = f.chrome?.runtime;
  return !g || typeof g.sendMessage != "function" ? null : (S) => g.sendMessage(S);
}
function pv(f) {
  if (!Le(f)) return Cf;
  const g = Le(f.counts) ? f.counts : {}, S = typeof f.status == "string" ? f.status : "IDLE";
  return {
    status: ["IDLE", "RUNNING", "PAUSED", "BLOCKED", "COMPLETED", "STOPPED"].includes(S) ? S : "IDLE",
    currentStep: Wl(f.currentStep),
    currentStepLabel: Wl(f.currentStepLabel),
    currentProfileUrl: Wl(f.currentProfileUrl),
    counts: {
      target: Ge(g.target),
      completed: Ge(g.completed),
      failed: Ge(g.failed),
      blocked: Ge(g.blocked)
    },
    blockedReason: Wl(f.blockedReason),
    blockedLabel: Wl(f.blockedLabel),
    notice: Wl(f.notice),
    quota: {
      used: Ge(Le(f.quota) ? f.quota.used : 0),
      limit: Ge(Le(f.quota) ? f.quota.limit : 0)
    },
    records: (Array.isArray(f.records) ? f.records : []).filter(Le).map((o) => ({
      profileUrl: Wl(o.profileUrl) ?? "",
      fullName: Wl(o.fullName),
      headline: Wl(o.headline),
      currentTitle: Wl(o.currentTitle),
      currentCompany: Wl(o.currentCompany),
      location: Wl(o.location),
      presentConfirmed: o.presentConfirmed === !0,
      collectedAt: Wl(o.collectedAt)
    })),
    log: (Array.isArray(f.log) ? f.log : []).filter(Le).map((o) => ({
      at: Wl(o.at) ?? "",
      step: Wl(o.step),
      status: Wl(o.status),
      note: Wl(o.note)
    }))
  };
}
function gv(f) {
  const g = async (S) => {
    try {
      return pv(await f(S));
    } catch {
      return Cf;
    }
  };
  return {
    getState: () => g({ type: "AIVOYA_GET_STATE" }),
    start: (S, o) => g({ type: "AIVOYA_TASK_START", input: { targetCount: S, ...o ? { keyword: o } : {} } }),
    pause: () => g({ type: "AIVOYA_TASK_PAUSE" }),
    resume: () => g({ type: "AIVOYA_TASK_RESUME" }),
    stop: () => g({ type: "AIVOYA_TASK_STOP" })
  };
}
function bv(f, g = 1e3) {
  const [S, o] = nl.useState(Cf), R = nl.useRef(!0), B = nl.useCallback((X) => {
    R.current && o(X);
  }, []);
  return nl.useEffect(() => {
    if (R.current = !0, !f) return () => {
      R.current = !1;
    };
    f.getState().then(B);
    const X = setInterval(() => {
      f.getState().then(B);
    }, g);
    return () => {
      R.current = !1, clearInterval(X);
    };
  }, [f, g, B]), { state: S, apply: B };
}
const Sv = {
  IDLE: "等待开始",
  RUNNING: "正在采集",
  PAUSED: "已暂停",
  BLOCKED: "需要人工处理",
  COMPLETED: "已完成",
  STOPPED: "已停止"
};
function Ev(f) {
  return Sv[f] ?? f;
}
function xv(f) {
  return f.status === "IDLE" && f.records.length === 0 ? {} : {
    status: f.status === "STOPPED" ? "CANCELLED" : f.status,
    taskId: f.status === "IDLE" ? null : "extension-task",
    counts: {
      target: f.counts.target,
      discovered: f.counts.completed + f.counts.failed,
      completed: f.counts.completed,
      failed: f.counts.failed,
      blocked: f.counts.blocked
    },
    // 任务跑完后 currentStepLabel 会被清空；「等待下一步」是进行时用语，
    // 结束态还挂着会和下面「已结束」的收尾文案对不上，换成明确的收尾态。
    currentOperatorLabel: f.currentStepLabel ?? (f.status === "COMPLETED" || f.status === "STOPPED" ? "任务已结束" : "等待下一步"),
    blockedReason: [f.blockedLabel, f.notice].filter(Boolean).join(" · ") || null,
    currentContact: f.currentProfileUrl ? { fullName: Av(f) ?? f.currentProfileUrl } : null,
    currentRecord: f.records.length > 0 ? Tv(f.records[0]) : null,
    recentResults: f.records.map(zv),
    // COMPLETED/STOPPED（面板侧显示为 CANCELLED）不能落回 'START'：那会让已经跑完的
    // 任务重新显示「下一步：填写条件并开始」，和进度条 100%、计数已完成互相矛盾。
    // RESULTS_CONTEXT 是 view-model.ts 里已有的「查看采集结果」文案，直接复用。
    safeNextStep: f.status === "BLOCKED" ? "USER_REVIEW" : f.status === "RUNNING" ? "CONTINUE" : f.status === "COMPLETED" || f.status === "STOPPED" ? "RESULTS_CONTEXT" : "START"
  };
}
function Av(f) {
  return f.records.find((S) => S.profileUrl === f.currentProfileUrl)?.fullName ?? null;
}
function Tv(f) {
  return {
    fullName: f.fullName ?? null,
    title: f.currentTitle ?? null,
    companyName: f.currentCompany ?? null,
    linkedinUrl: f.profileUrl,
    sourceUrl: f.profileUrl,
    collectedAt: f.collectedAt ?? null
  };
}
function zv(f) {
  return {
    recordId: f.profileUrl,
    fullName: f.fullName ?? null,
    title: f.currentTitle ?? null,
    companyName: f.currentCompany ?? null,
    linkedinUrl: f.profileUrl,
    sourceUrl: f.profileUrl,
    collectedAt: f.collectedAt ?? null,
    status: f.presentConfirmed ? "在职已确认" : "已保存"
  };
}
function Le(f) {
  return f !== null && typeof f == "object" && !Array.isArray(f);
}
function Wl(f) {
  return typeof f == "string" && f.trim() !== "" ? f : null;
}
function Ge(f) {
  return typeof f == "number" && Number.isFinite(f) && f >= 0 ? f : 0;
}
const Mf = "aivoyaDetailPanelCollapsed";
function Wd(f) {
  return f.chrome?.storage?.local ?? null;
}
let $d = !1;
async function Nv(f = globalThis) {
  const g = Wd(f);
  if (!g) return $d;
  try {
    const o = (await g.get(Mf))?.[Mf];
    return typeof o == "boolean" ? o : !1;
  } catch {
    return !1;
  }
}
async function _v(f, g = globalThis) {
  const S = Wd(g);
  if (!S) {
    $d = f;
    return;
  }
  try {
    await S.set({ [Mf]: f });
  } catch {
  }
}
const Ov = {
  AUTHENTICATED: "已登录",
  LOGIN_REQUIRED: "等待登录",
  SECURITY_CHECK: "等待你完成安全验证",
  UNKNOWN: wd
}, Uv = {
  AUTHENTICATED: "AUTHENTICATED",
  LOGIN_REQUIRED: "WAITING_FOR_LOGIN",
  SECURITY_CHECK: "SECURITY_CHECK",
  UNKNOWN: "UNKNOWN"
};
function Dv(f = globalThis) {
  const g = f.AivoyaAuthState;
  if (!g || typeof g.observe != "function") return { status: "UNKNOWN", profileUrl: null };
  try {
    return g.observe(f.document, f.location.href, null);
  } catch {
    return { status: "UNKNOWN", profileUrl: null };
  }
}
function Mv(f, g) {
  const o = f.status === "AUTHENTICATED" && f.account ? f.account : null;
  return {
    runtime: {
      schemaVersion: 3,
      updatedAt: g,
      executionMode: "BROWSER_BRIDGE",
      browser: {
        status: Ov[f.status],
        currentUrl: f.profileUrl,
        needsHuman: f.status === "SECURITY_CHECK"
      },
      account: o ? {
        fullName: $a(o.fullName),
        headline: $a(o.headline),
        title: $a(o.title),
        companyName: $a(o.companyName),
        location: $a(o.location),
        profileUrl: f.profileUrl,
        sourceUrl: f.profileUrl,
        observedAt: g,
        avatarUrl: $a(o.avatarUrl),
        avatarAvailable: $a(o.avatarUrl) !== null,
        avatarContentType: null
      } : null,
      browserBridge: {
        status: Uv[f.status],
        paired: !0,
        profileUrl: f.profileUrl,
        observedAt: g,
        pairingExpiresAt: null
      },
      taskId: null,
      status: "IDLE",
      controlOwner: "HUMAN",
      epoch: 0,
      phase: "SEARCH",
      currentOperatorLabel: "等待下一步",
      counts: { target: 0, discovered: 0, completed: 0, failed: 0, blocked: 0 },
      currentContact: null,
      currentRecord: null,
      currentEvidence: [],
      recentResults: [],
      blockedReason: null,
      safeNextStep: "START",
      controlAvailability: { startTask: !1, pauseAndTakeOver: !1, rerunCurrent: !1, endTask: !1 },
      warnings: []
    }
  };
}
function $a(f) {
  return typeof f == "string" && f.trim() !== "" ? f.trim() : null;
}
const Rv = 3e3, Zd = {
  LOGIN_REQUIRED: {
    heading: "等待登录 LinkedIn",
    description: "请在右侧页面用你平时的方式登录。密码、验证码和 Cookie 都不会传给 Aivoya。",
    steps: ["在右侧页面完成 LinkedIn 登录", "登录成功后面板会自动恢复采集工作台"]
  },
  SECURITY_CHECK: {
    heading: "请先完成安全验证",
    description: "LinkedIn 要求你本人完成安全验证。请在右侧页面按提示处理，处理完面板会自动接上。",
    steps: ["在右侧页面按 LinkedIn 的提示完成验证", "验证通过后面板会自动恢复采集工作台"]
  },
  UNKNOWN: {
    heading: "登录状态待确认",
    description: "当前页面读不出登录状态，这不代表你没有登录。打开领英首页或你的个人主页后即可判定。",
    steps: ["打开 linkedin.com 首页或你的个人主页", "面板会自动重新判定"]
  }
}, Cv = {
  LOGIN_REQUIRED: "等待你登录",
  SECURITY_CHECK: "等待你完成安全验证",
  UNKNOWN: "页面状态待确认"
};
function jv(f = window) {
  try {
    const g = new URL(f.location.href);
    if (!/^\/search\/results\/people\/?/u.test(g.pathname)) return null;
    const S = [], o = g.searchParams.get("keywords");
    o && S.push(`关键词「${o}」`);
    const R = g.searchParams.get("title");
    R && S.push(`职位「${R}」`);
    const B = g.searchParams.get("geoUrn") ?? g.searchParams.get("location");
    return B && S.push(`地区「${B}」`), S.length > 0 ? S.join(" · ") : "当前候选列表页（未识别到具体关键词）";
  } catch {
    return null;
  }
}
function Hv({
  onDetailCollapsedChange: f,
  observe: g = Dv,
  observeAsync: S,
  recheckIntervalMs: o = Rv,
  collector: R,
  pollIntervalMs: B = 1e3,
  detailCollapsed: X,
  forceDetailCollapsed: cl = !1,
  onPopout: U,
  onRetract: T
}) {
  const [K, j] = nl.useState(() => S ? { status: "UNKNOWN", profileUrl: null } : g()), [hl, ql] = nl.useState(() => (/* @__PURE__ */ new Date()).toISOString()), [Nl, ul] = nl.useState(null), [ft, Dl] = nl.useState(!1), gl = cl || (X ?? ft);
  nl.useEffect(() => {
    if (X !== void 0) return;
    let V = !0;
    return Nv().then((E) => {
      V && Dl(E);
    }), () => {
      V = !1;
    };
  }, [X]);
  const Ql = nl.useCallback(() => {
    const V = !gl;
    f?.(V), X === void 0 && (Dl(V), _v(V));
  }, [gl, f, X]), Tl = nl.useCallback(() => {
    if (S) {
      S().then((V) => {
        j(V), ql((/* @__PURE__ */ new Date()).toISOString());
      });
      return;
    }
    j(g()), ql((/* @__PURE__ */ new Date()).toISOString());
  }, [g, S]);
  nl.useEffect(() => {
    Tl();
  }, [Tl]), nl.useEffect(() => {
    const V = window.setInterval(Tl, o);
    return () => window.clearInterval(V);
  }, [Tl, o]), nl.useEffect(() => {
    const V = () => Tl();
    return window.addEventListener("aivoya:route-change", V), () => window.removeEventListener("aivoya:route-change", V);
  }, [Tl]);
  const ll = nl.useMemo(() => {
    if (R !== void 0) return R;
    const V = yv();
    return V ? gv(V) : null;
  }, [R]), { state: L, apply: _l } = bv(ll, B), lt = nl.useMemo(() => ll ? {
    canStart: L.status !== "RUNNING" && L.status !== "PAUSED",
    canPause: L.status === "RUNNING",
    canResume: L.status === "PAUSED",
    canStop: L.status === "RUNNING" || L.status === "PAUSED",
    onStart: (V, E) => {
      const _ = E.trim();
      return ul(_ ? `关键词「${_}」（自动搜索）` : jv()), ll.start(V, _).then(_l);
    },
    onPause: () => ll.pause().then(_l),
    onResume: () => ll.resume().then(_l),
    onStop: () => ll.stop().then(_l)
  } : null, [ll, L.status, _l]), $l = Mv(K, hl), Yl = {
    ...$l.runtime,
    ...xv(L)
  }, zl = { ...$l, runtime: Yl }, bt = Jd(Yl, { hasController: !1 }), st = /* @__PURE__ */ h.jsxs("div", { className: "panel-brand", children: [
    /* @__PURE__ */ h.jsx("span", { className: "panel-brand-mark", "aria-hidden": "true", children: "A" }),
    /* @__PURE__ */ h.jsx("span", { className: "panel-brand-name", children: "Aivoya" }),
    /* @__PURE__ */ h.jsxs("div", { className: "panel-header-actions", children: [
      U && /* @__PURE__ */ h.jsx(
        "button",
        {
          type: "button",
          className: "panel-popout-button",
          onClick: U,
          title: "弹出到独立窗口",
          "aria-label": "弹出到独立窗口",
          children: /* @__PURE__ */ h.jsx(Ym, { size: 14 })
        }
      ),
      T && /* @__PURE__ */ h.jsx(
        "button",
        {
          type: "button",
          className: "panel-popout-button",
          onClick: T,
          title: "收回到页面",
          "aria-label": "收回到页面",
          children: /* @__PURE__ */ h.jsx(jm, { size: 14 })
        }
      ),
      !gl && /* @__PURE__ */ h.jsx(
        "button",
        {
          type: "button",
          className: "panel-collapse-button",
          onClick: Ql,
          title: "折叠详情面板",
          "aria-label": "折叠详情面板",
          "aria-expanded": !gl,
          children: /* @__PURE__ */ h.jsx(Qm, { size: 14 })
        }
      )
    ] })
  ] });
  return /* @__PURE__ */ h.jsxs("div", { className: "panel-shell", children: [
    /* @__PURE__ */ h.jsx("div", { className: "panel-topbar", children: st }),
    /* @__PURE__ */ h.jsxs("div", { className: "panel-content-row", children: [
      gl && /* @__PURE__ */ h.jsxs(
        "button",
        {
          type: "button",
          className: "panel-handle",
          onClick: Ql,
          title: "展开详情面板",
          "aria-label": "展开详情面板",
          children: [
            /* @__PURE__ */ h.jsx(Vm, { size: 18 }),
            /* @__PURE__ */ h.jsxs("span", { className: "panel-handle-label", "aria-hidden": "true", children: [
              "展",
              /* @__PURE__ */ h.jsx("br", {}),
              "开"
            ] })
          ]
        }
      ),
      /* @__PURE__ */ h.jsx("div", { className: `panel-detail${gl ? " is-collapsed" : ""}`, "aria-hidden": gl, inert: gl, children: K.status === "AUTHENTICATED" ? /* @__PURE__ */ h.jsx(
        rv,
        {
          state: zl,
          view: bt,
          controller: null,
          liveControls: lt,
          liveLog: L.log,
          statusLabelOverride: ll ? Ev(L.status) : null,
          eyebrow: "领英 · 浏览器扩展",
          showFocusControls: !1,
          roundSearchLabel: Nl,
          readonlyNote: "采集控制器尚未接入；当前面板只读取本页公开信息，不执行任何操作。",
          avatarSrc: (V) => V.avatarUrl
        }
      ) : /* @__PURE__ */ h.jsx(
        hv,
        {
          bridge: bt.bridge,
          copy: Zd[K.status] ?? Zd.UNKNOWN,
          statusLabel: Cv[K.status],
          eyebrow: "领英 · 浏览器扩展",
          unavailableNote: "扩展不会代替你输入账号、点击登录或处理验证码。"
        }
      ) })
    ] })
  ] });
}
const Bv = ':host{--background: 40 23% 94%;--foreground: 0 0% 9%;--primary: 205 90% 40%;--secondary: 40 23% 94%;--muted-foreground: 0 0% 40%;--border: 0 0% 0%;--ring: 205 90% 40%;--radius: .5rem;--sand-50: #f4f2ee;--sand-100: rgba(0, 0, 0, .06);--sand-200: rgba(0, 0, 0, .08);--sand-300: rgba(0, 0, 0, .15);--sand-600: rgba(0, 0, 0, .6);--sand-700: rgba(0, 0, 0, .75);--sand-800: rgba(0, 0, 0, .9);--pine-950: #004182;--pine-900: #004182;--pine-800: rgba(0, 0, 0, .9);--pine-700: #0a66c2;--pine-600: #0a66c2;--pine-100: #e5f0fb;--pine-50: #f0f7fd;--amber-500: #d98e2b;--amber-100: #fff4df;--amber-700: #79500f;--red-100: #fbefed;--red-700: #8b2f28;--font-display: -apple-system, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;--font-sans: -apple-system, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;--font-mono: "IBM Plex Mono", ui-monospace, monospace;all:initial;display:block;font-family:var(--font-sans);font-size:14px;line-height:normal;color:var(--sand-800);text-align:left;direction:ltr}*,*:before,*:after{box-sizing:border-box}button,input,select,textarea{font:inherit;color:inherit;margin:0}button{cursor:pointer}button:disabled{cursor:default}button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid rgba(217,142,43,.6);outline-offset:2px}h1,h2,p,ol,ul{margin:0}img{max-width:100%}.panel-shell{display:flex;flex-direction:column;width:100%;height:100%;overflow:hidden;background:var(--sand-50)}.panel-topbar{flex:0 0 var(--aivoya-linkedin-topbar-height, 52px);display:flex;align-items:center;min-height:var(--aivoya-linkedin-topbar-height, 52px);padding:0 16px;border-bottom:1px solid rgba(0,0,0,.08);background:#fff}.panel-topbar:empty{display:none}.panel-content-row{display:flex;flex:1 1 auto;min-height:0;overflow:hidden}.panel-handle{flex:0 0 auto;align-self:center;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;width:26px;height:68px;min-height:64px;margin:0 auto;padding:0;border:1px solid var(--sand-200);border-radius:10px;color:var(--pine-700);background:#fff;box-shadow:0 1px 4px #0000001f}.panel-handle:hover{color:var(--pine-950);background:var(--pine-50);box-shadow:0 2px 7px #0000002e}.panel-handle-label{margin-top:1px;color:var(--pine-700);font:600 9px/1.25 var(--font-mono);letter-spacing:.01em;text-align:center}.panel-handle:hover .panel-handle-label{color:var(--pine-950)}.panel-detail{flex:1 1 auto;min-width:0;overflow:hidden;transition:flex-basis .15s ease,opacity .15s ease}.panel-detail.is-collapsed{flex:0 0 0;width:0;opacity:0;pointer-events:none}.guided-panel{display:grid;grid-template-rows:auto minmax(0,1fr);min-width:0;height:100%;background:transparent}.panel-header{display:flex;flex-direction:column;gap:10px;padding:16px 24px;border-bottom:1px solid var(--sand-200);background:var(--sand-50)}.panel-header-title-row{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;min-width:0}.panel-header-title-row>div{min-width:0;overflow:hidden}.eyebrow{display:block;overflow:hidden;color:var(--sand-600);font:600 10px var(--font-mono);letter-spacing:.12em;text-overflow:ellipsis;white-space:nowrap}.panel-header h1{margin-top:5px;overflow:hidden;color:var(--sand-800);font:700 20px var(--font-display);letter-spacing:-.01em;text-overflow:ellipsis;white-space:nowrap}.collection-status{flex:0 0 auto;padding:4px 10px;border:1px solid var(--sand-200);border-radius:999px;color:var(--pine-700);background:var(--pine-50);font-size:11px;white-space:nowrap;cursor:default}.collection-status.is-done{color:var(--pine-950);background:var(--pine-100);border-color:var(--pine-600);font-weight:650}.header-actions{display:flex;align-items:center;gap:7px}.focus-login,.focus-exit{padding:5px 8px;border:1px solid var(--pine-700);border-radius:999px;color:var(--pine-700);background:#fff;font-size:10px;font-weight:650;white-space:nowrap}.focus-login:hover,.focus-exit:hover{background:#0a66c214}.focus-exit{color:var(--red-700);border-color:var(--red-700)}.focus-exit:hover{background:var(--red-100)}.panel-brand{display:flex;align-items:center;gap:8px;width:100%}.panel-brand-mark{flex:0 0 auto;display:grid;place-items:center;width:26px;height:26px;border-radius:8px;color:var(--pine-950);background:var(--amber-500);font:800 13px var(--font-display)}.panel-brand-name{flex:0 0 auto;color:var(--pine-700);font:700 12px var(--font-display);letter-spacing:.02em}.panel-header-actions{flex:1 1 auto;min-width:0;margin-left:auto;display:flex;align-items:center;justify-content:flex-end;gap:6px}.panel-popout-button{flex:0 0 auto;display:grid;place-items:center;width:26px;height:26px;border:1px solid var(--sand-300);border-radius:7px;color:var(--pine-700);background:#fff}.panel-popout-button:hover{background:var(--pine-50)}.panel-collapse-button{flex:0 0 auto;display:grid;place-items:center;width:26px;height:26px;border:1px solid var(--sand-300);border-radius:7px;color:var(--pine-700);background:#fff}.panel-collapse-button:hover{background:var(--pine-50)}.collection-panel-body{min-height:0;overflow:auto;padding:22px 24px 24px}.collection-card{margin-bottom:8px;border:1px solid var(--sand-200);border-radius:8px;background:#fff}.collection-card:last-child{margin-bottom:0}.collection-card-heading{display:flex;align-items:center;gap:7px;color:var(--pine-700);font-size:11px;font-weight:650;letter-spacing:.02em}.task-card{padding:16px}.task-card h2,.account-card h2,.recent-card h2{margin-top:7px;color:var(--sand-800);font:650 16px var(--font-display)}.task-card p{margin-top:5px;color:var(--sand-600);font-size:12px}progress{width:100%;height:6px;margin:14px 0 7px;border:0;border-radius:99px;overflow:hidden;background:var(--sand-200);-moz-appearance:none;appearance:none;-webkit-appearance:none}progress::-webkit-progress-bar{background:var(--sand-200)}progress::-webkit-progress-value{border-radius:99px;background:var(--pine-600)}.progress-meta{display:flex;justify-content:space-between;color:var(--sand-600);font:11px var(--font-mono)}.summary-grid{display:grid;grid-template-columns:repeat(3,1fr);margin-top:13px;border-top:1px solid var(--sand-200)}.summary-grid div{display:flex;flex-direction:column;gap:3px;padding:10px 8px 0}.summary-grid div:first-child{padding-left:0}.summary-grid div:last-child{padding-right:0}.summary-grid div+div{border-left:1px solid var(--sand-200)}.summary-grid strong{color:var(--pine-800);font:700 18px var(--font-display)}.summary-grid span{color:var(--sand-600);font-size:10px}.account-card{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr);gap:11px;align-items:start;padding:14px 15px}.account-avatar-fallback{display:grid;place-items:center;width:42px;height:42px;border:1px solid var(--pine-100);border-radius:10px;color:var(--pine-600);background:var(--pine-50)}.account-avatar{display:block;width:42px;height:42px;border:1px solid var(--sand-200);border-radius:10px;-o-object-fit:cover;object-fit:cover;background:var(--sand-100)}.account-copy{min-width:0;padding-right:50px}.account-copy h2{margin-top:5px;font-size:14px}.account-copy p{margin-top:3px;overflow:hidden;color:var(--sand-600);font-size:11px;line-height:1.45;text-overflow:ellipsis;white-space:nowrap}.account-observed{display:block;margin-top:5px;color:#00000073;font-size:10px}.browser-state{position:absolute;top:13px;right:13px;padding:3px 8px;border:1px solid var(--sand-200);border-radius:999px;color:var(--sand-600);background:var(--sand-100);font-size:10px;white-space:nowrap}.human-alert{position:absolute;right:13px;bottom:11px;display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border:1px solid #ecd3a8;border-radius:999px;color:var(--amber-700);background:var(--amber-100);font-size:10px}.fields-card{overflow:hidden}.section-heading.compact{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:14px 15px 12px}.section-heading h2{margin-top:5px;color:var(--sand-800);font:650 15px var(--font-display)}.field-note{color:var(--sand-600);font-size:10px;white-space:nowrap}.field-list,.recent-results{border-top:1px solid var(--sand-200)}.field-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;padding:10px 15px;border-bottom:1px solid var(--sand-100)}.field-row:last-child{border-bottom:0}.field-content{min-width:0}.field-name{display:block;margin-bottom:3px;color:var(--sand-600);font-size:10px}.field-content strong{display:block;overflow:hidden;color:var(--sand-800);font-size:12px;font-weight:600;text-overflow:ellipsis;white-space:nowrap}.field-content strong.muted{color:#00000059;font-weight:500}.field-meta{display:flex;flex-direction:column;align-items:flex-end;gap:4px}.field-meta small{max-width:110px;overflow:hidden;color:var(--sand-600);font-size:9px;text-overflow:ellipsis;white-space:nowrap}.field-status,.result-status{display:inline-flex;align-items:center;min-height:21px;padding:3px 7px;border:1px solid var(--sand-200);border-radius:999px;color:var(--sand-600);background:var(--sand-50);font-size:10px;white-space:nowrap}.recent-card{overflow:hidden}.view-all-button{padding:4px 9px;border:1px solid var(--pine-700);border-radius:999px;color:var(--pine-700);background:#fff;font-size:10px;font-weight:650;white-space:nowrap}.view-all-button:hover{background:#0a66c214}.empty-state{padding:18px 15px;color:var(--sand-600);font-size:11px;line-height:1.65}.result-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 15px;border-bottom:1px solid var(--sand-100)}.result-row:last-child{border-bottom:0}.result-row div{min-width:0}.result-row strong,.result-row span{display:block}.result-row strong{overflow:hidden;font-size:12px;text-overflow:ellipsis;white-space:nowrap}.result-row div span{margin-top:3px;color:var(--sand-600);font-size:10px}.collection-form{display:grid;gap:11px}.collection-field{display:grid;gap:6px;color:var(--sand-700);font-size:11px;font-weight:650}.collection-field input,.collection-field select{width:100%;height:34px;padding:0 9px;border:1px solid var(--sand-300);border-radius:8px;color:var(--sand-800);background:var(--sand-50);font-size:12px;font-weight:400}.collection-field input:focus,.collection-field select:focus{border-color:var(--pine-600);outline:2px solid rgba(10,102,194,.15)}.collection-field-row{display:grid;grid-template-columns:1fr 1fr;gap:9px}.scope-fieldset{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin:0;padding:9px;border:1px solid var(--sand-200);border-radius:8px;color:var(--sand-700);font-size:11px}.scope-fieldset legend{padding:0 4px;color:var(--sand-600);font-size:10px}.scope-fieldset label{display:flex;align-items:center;gap:5px}.scope-fieldset input{accent-color:var(--pine-600)}.scope-fieldset label.scope-option-disabled{color:var(--sand-600)}.scope-full-note{grid-column:1 / -1;margin:0;color:var(--sand-700);font-size:11px;font-weight:400;line-height:1.6}.scope-option-badge{padding:1px 5px;border-radius:999px;color:var(--amber-700);background:var(--amber-100);font-size:9px;font-weight:650;white-space:nowrap}.round-search-label{margin-top:6px;color:var(--sand-600);font-size:10px;line-height:1.5}.start-collection-button{min-height:36px;border:0;border-radius:999px;color:#fff;background:var(--pine-600);font-size:13px;font-weight:600}.start-collection-button:hover:not(:disabled){background:#004182}.start-collection-button:disabled{opacity:.45}.readonly-note,.control-hint{color:var(--sand-600);font-size:10px;line-height:1.5}.focus-note{margin-bottom:12px;padding:10px 11px;border:1px solid var(--sand-200);border-radius:8px;color:var(--sand-600);background:var(--amber-100);font-size:10px;line-height:1.55}.task-status-card{padding:15px}.task-status-card h2{margin-top:7px;color:var(--sand-800);font:650 16px var(--font-display)}.current-action{margin-top:5px;color:var(--pine-700);font-size:11px}.safe-next-step{margin-top:5px;color:var(--sand-600);font-size:10px}.blocked-reason{margin-top:10px;padding:8px 9px;border-radius:8px;color:var(--red-700);background:var(--red-100);font-size:11px;line-height:1.5}.controls-card{padding:12px 15px}.control-row{display:grid;gap:7px}.control-row button{min-height:31px;padding:5px 9px;border:1px solid var(--pine-700);border-radius:999px;color:var(--pine-700);background:#fff;font-size:11px;font-weight:650}.control-row button:hover:not(:disabled){background:#0a66c214}.control-row button:disabled{opacity:.42}.control-row .danger-control{color:var(--red-700);border-color:var(--red-700)}.control-row .danger-control:hover:not(:disabled){background:var(--red-100)}.control-hint{margin-top:8px}.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}.login-assistant-body{display:flex;min-height:0}.login-assistant-card{width:100%;padding:22px 18px}.login-assistant-card h2{margin-top:14px;color:var(--sand-800);font:650 20px var(--font-display)}.login-assistant-card>p{margin-top:9px;color:var(--sand-600);font-size:12px;line-height:1.65}.login-steps{display:grid;gap:10px;margin:22px 0;padding-left:22px;color:var(--sand-700);font-size:12px;line-height:1.55}.secondary-browser-button{width:100%;margin-top:9px;padding:10px 12px;border:1px solid var(--pine-700);border-radius:999px;color:var(--pine-700);background:#fff;font-size:12px;font-weight:650}.secondary-browser-button:hover:not(:disabled){background:#0a66c214}.secondary-browser-button:disabled{opacity:.45}@media(prefers-reduced-motion:reduce){*,*:before,*:after{transition-duration:.01ms!important}}.execution-log{border-top:1px solid var(--sand-200);max-height:208px;overflow-y:auto}.log-row{display:grid;grid-template-columns:58px 1fr auto;align-items:baseline;gap:8px;padding:7px 15px;border-bottom:1px solid var(--sand-100)}.log-row:last-child{border-bottom:0}.log-time{color:var(--sand-600);font-size:10px;font-variant-numeric:tabular-nums}.log-note{min-width:0;overflow:hidden;font-size:11px;line-height:1.5;text-overflow:ellipsis;white-space:nowrap}.log-status{color:var(--sand-600);font-size:10px;white-space:nowrap}', qv = ["AUTHENTICATED", "LOGIN_REQUIRED", "SECURITY_CHECK", "UNKNOWN"];
function Yv(f) {
  return typeof f == "string" && qv.includes(f);
}
function Lv(f) {
  if (typeof f != "object" || f === null) return !1;
  const g = f;
  return !(!Yv(g.status) || g.profileUrl !== null && typeof g.profileUrl != "string");
}
function Fd(f = globalThis) {
  const g = f.chrome;
  return g?.tabs ? g : null;
}
function Gv(f = globalThis) {
  return f.chrome?.runtime ?? null;
}
const Xv = "AIVOYA_PANEL_RETRACT";
function Qv(f = globalThis) {
  Gv(f)?.sendMessage({ type: Xv })?.catch?.(() => {
  });
}
const Xn = { status: "UNKNOWN", profileUrl: null };
async function Zv(f = globalThis) {
  const g = Fd(f);
  if (!g) return Xn;
  let S;
  try {
    const [o] = await g.tabs.query({ active: !0, currentWindow: !0 });
    if (S = o?.url?.startsWith("https://www.linkedin.com/") ? o : void 0, !S) {
      const [R] = await g.tabs.query({ url: "https://www.linkedin.com/*" });
      S = R;
    }
  } catch {
    return Xn;
  }
  if (!S?.id) return Xn;
  try {
    const o = await g.tabs.sendMessage(S.id, { type: "AIVOYA_AUTH_STATE_READ" });
    return Lv(o) ? o : Xn;
  } catch {
    return Xn;
  }
}
function Vv() {
  const f = document.getElementById("root");
  if (!f) return;
  const g = document.createElement("div");
  g.style.cssText = "position:fixed;inset:0;width:100%;height:100%", f.appendChild(g);
  const S = g.attachShadow({ mode: "open" }), o = document.createElement("style");
  o.textContent = Bv;
  const R = document.createElement("div");
  R.id = "aivoya-sidepanel-root", R.style.height = "100%", S.append(o, R), Nm.createRoot(R).render(/* @__PURE__ */ h.jsx(
    Hv,
    {
      observeAsync: () => Zv(),
      onRetract: () => Qv(),
      detailCollapsed: !1
    }
  ));
}
function Kv() {
  const f = Fd();
  f && (f.tabs.onActivated.addListener(() => {
    window.dispatchEvent(new CustomEvent("aivoya:route-change"));
  }), f.tabs.onUpdated.addListener((g, S) => {
    S.status === "complete" && window.dispatchEvent(new CustomEvent("aivoya:route-change"));
  }));
}
async function wv() {
  Vv(), Kv();
}
wv();
export {
  Zv as observeActiveLinkedInTab
};
