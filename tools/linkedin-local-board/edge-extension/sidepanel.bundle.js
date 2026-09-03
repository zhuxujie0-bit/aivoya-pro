var zf = { exports: {} }, Bn = {};
var Cr;
function Eh() {
  if (Cr) return Bn;
  Cr = 1;
  var f = /* @__PURE__ */ Symbol.for("react.transitional.element"), g = /* @__PURE__ */ Symbol.for("react.fragment");
  function E(o, R, B) {
    var X = null;
    if (B !== void 0 && (X = "" + B), R.key !== void 0 && (X = "" + R.key), "key" in R) {
      B = {};
      for (var al in R)
        al !== "key" && (B[al] = R[al]);
    } else B = R;
    return R = B.ref, {
      $$typeof: f,
      type: o,
      key: X,
      ref: R !== void 0 ? R : null,
      props: B
    };
  }
  return Bn.Fragment = g, Bn.jsx = E, Bn.jsxs = E, Bn;
}
var jr;
function Ah() {
  return jr || (jr = 1, zf.exports = Eh()), zf.exports;
}
var m = Ah(), Nf = { exports: {} }, Yn = {}, _f = { exports: {} }, Of = {};
var Hr;
function xh() {
  return Hr || (Hr = 1, (function(f) {
    function g(b, _) {
      var Y = b.length;
      b.push(_);
      l: for (; 0 < Y; ) {
        var ul = Y - 1 >>> 1, sl = b[ul];
        if (0 < R(sl, _))
          b[ul] = _, b[Y] = sl, Y = ul;
        else break l;
      }
    }
    function E(b) {
      return b.length === 0 ? null : b[0];
    }
    function o(b) {
      if (b.length === 0) return null;
      var _ = b[0], Y = b.pop();
      if (Y !== _) {
        b[0] = Y;
        l: for (var ul = 0, sl = b.length, r = sl >>> 1; ul < r; ) {
          var N = 2 * (ul + 1) - 1, O = b[N], D = N + 1, Q = b[D];
          if (0 > R(O, Y))
            D < sl && 0 > R(Q, O) ? (b[ul] = Q, b[D] = Y, ul = D) : (b[ul] = O, b[N] = Y, ul = N);
          else if (D < sl && 0 > R(Q, Y))
            b[ul] = Q, b[D] = Y, ul = D;
          else break l;
        }
      }
      return _;
    }
    function R(b, _) {
      var Y = b.sortIndex - _.sortIndex;
      return Y !== 0 ? Y : b.id - _.id;
    }
    if (f.unstable_now = void 0, typeof performance == "object" && typeof performance.now == "function") {
      var B = performance;
      f.unstable_now = function() {
        return B.now();
      };
    } else {
      var X = Date, al = X.now();
      f.unstable_now = function() {
        return X.now() - al;
      };
    }
    var U = [], T = [], V = 1, j = null, ml = 3, Xl = !1, Ll = !1, El = !1, Al = !1, Yl = typeof setTimeout == "function" ? setTimeout : null, Fl = typeof clearTimeout == "function" ? clearTimeout : null, Ml = typeof setImmediate < "u" ? setImmediate : null;
    function _l(b) {
      for (var _ = E(T); _ !== null; ) {
        if (_.callback === null) o(T);
        else if (_.startTime <= b)
          o(T), _.sortIndex = _.expirationTime, g(U, _);
        else break;
        _ = E(T);
      }
    }
    function Il(b) {
      if (El = !1, _l(b), !Ll)
        if (E(U) !== null)
          Ll = !0, fl || (fl = !0, Tl());
        else {
          var _ = E(T);
          _ !== null && w(Il, _.startTime - b);
        }
    }
    var fl = !1, H = -1, xl = 5, at = -1;
    function Dt() {
      return Al ? !0 : !(f.unstable_now() - at < xl);
    }
    function Dl() {
      if (Al = !1, fl) {
        var b = f.unstable_now();
        at = b;
        var _ = !0;
        try {
          l: {
            Ll = !1, El && (El = !1, Fl(H), H = -1), Xl = !0;
            var Y = ml;
            try {
              t: {
                for (_l(b), j = E(U); j !== null && !(j.expirationTime > b && Dt()); ) {
                  var ul = j.callback;
                  if (typeof ul == "function") {
                    j.callback = null, ml = j.priorityLevel;
                    var sl = ul(
                      j.expirationTime <= b
                    );
                    if (b = f.unstable_now(), typeof sl == "function") {
                      j.callback = sl, _l(b), _ = !0;
                      break t;
                    }
                    j === E(U) && o(U), _l(b);
                  } else o(U);
                  j = E(U);
                }
                if (j !== null) _ = !0;
                else {
                  var r = E(T);
                  r !== null && w(
                    Il,
                    r.startTime - b
                  ), _ = !1;
                }
              }
              break l;
            } finally {
              j = null, ml = Y, Xl = !1;
            }
            _ = void 0;
          }
        } finally {
          _ ? Tl() : fl = !1;
        }
      }
    }
    var Tl;
    if (typeof Ml == "function")
      Tl = function() {
        Ml(Dl);
      };
    else if (typeof MessageChannel < "u") {
      var Ql = new MessageChannel(), et = Ql.port2;
      Ql.port1.onmessage = Dl, Tl = function() {
        et.postMessage(null);
      };
    } else
      Tl = function() {
        Yl(Dl, 0);
      };
    function w(b, _) {
      H = Yl(function() {
        b(f.unstable_now());
      }, _);
    }
    f.unstable_IdlePriority = 5, f.unstable_ImmediatePriority = 1, f.unstable_LowPriority = 4, f.unstable_NormalPriority = 3, f.unstable_Profiling = null, f.unstable_UserBlockingPriority = 2, f.unstable_cancelCallback = function(b) {
      b.callback = null;
    }, f.unstable_forceFrameRate = function(b) {
      0 > b || 125 < b ? console.error(
        "forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"
      ) : xl = 0 < b ? Math.floor(1e3 / b) : 5;
    }, f.unstable_getCurrentPriorityLevel = function() {
      return ml;
    }, f.unstable_next = function(b) {
      switch (ml) {
        case 1:
        case 2:
        case 3:
          var _ = 3;
          break;
        default:
          _ = ml;
      }
      var Y = ml;
      ml = _;
      try {
        return b();
      } finally {
        ml = Y;
      }
    }, f.unstable_requestPaint = function() {
      Al = !0;
    }, f.unstable_runWithPriority = function(b, _) {
      switch (b) {
        case 1:
        case 2:
        case 3:
        case 4:
        case 5:
          break;
        default:
          b = 3;
      }
      var Y = ml;
      ml = b;
      try {
        return _();
      } finally {
        ml = Y;
      }
    }, f.unstable_scheduleCallback = function(b, _, Y) {
      var ul = f.unstable_now();
      switch (typeof Y == "object" && Y !== null ? (Y = Y.delay, Y = typeof Y == "number" && 0 < Y ? ul + Y : ul) : Y = ul, b) {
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
      return sl = Y + sl, b = {
        id: V++,
        callback: _,
        priorityLevel: b,
        startTime: Y,
        expirationTime: sl,
        sortIndex: -1
      }, Y > ul ? (b.sortIndex = Y, g(T, b), E(U) === null && b === E(T) && (El ? (Fl(H), H = -1) : El = !0, w(Il, Y - ul))) : (b.sortIndex = sl, g(U, b), Ll || Xl || (Ll = !0, fl || (fl = !0, Tl()))), b;
    }, f.unstable_shouldYield = Dt, f.unstable_wrapCallback = function(b) {
      var _ = ml;
      return function() {
        var Y = ml;
        ml = _;
        try {
          return b.apply(this, arguments);
        } finally {
          ml = Y;
        }
      };
    };
  })(Of)), Of;
}
var Lr;
function Th() {
  return Lr || (Lr = 1, _f.exports = xh()), _f.exports;
}
var Uf = { exports: {} }, Z = {};
var Br;
function zh() {
  if (Br) return Z;
  Br = 1;
  var f = /* @__PURE__ */ Symbol.for("react.transitional.element"), g = /* @__PURE__ */ Symbol.for("react.portal"), E = /* @__PURE__ */ Symbol.for("react.fragment"), o = /* @__PURE__ */ Symbol.for("react.strict_mode"), R = /* @__PURE__ */ Symbol.for("react.profiler"), B = /* @__PURE__ */ Symbol.for("react.consumer"), X = /* @__PURE__ */ Symbol.for("react.context"), al = /* @__PURE__ */ Symbol.for("react.forward_ref"), U = /* @__PURE__ */ Symbol.for("react.suspense"), T = /* @__PURE__ */ Symbol.for("react.memo"), V = /* @__PURE__ */ Symbol.for("react.lazy"), j = /* @__PURE__ */ Symbol.for("react.activity"), ml = Symbol.iterator;
  function Xl(r) {
    return r === null || typeof r != "object" ? null : (r = ml && r[ml] || r["@@iterator"], typeof r == "function" ? r : null);
  }
  var Ll = {
    isMounted: function() {
      return !1;
    },
    enqueueForceUpdate: function() {
    },
    enqueueReplaceState: function() {
    },
    enqueueSetState: function() {
    }
  }, El = Object.assign, Al = {};
  function Yl(r, N, O) {
    this.props = r, this.context = N, this.refs = Al, this.updater = O || Ll;
  }
  Yl.prototype.isReactComponent = {}, Yl.prototype.setState = function(r, N) {
    if (typeof r != "object" && typeof r != "function" && r != null)
      throw Error(
        "takes an object of state variables to update or a function which returns an object of state variables."
      );
    this.updater.enqueueSetState(this, r, N, "setState");
  }, Yl.prototype.forceUpdate = function(r) {
    this.updater.enqueueForceUpdate(this, r, "forceUpdate");
  };
  function Fl() {
  }
  Fl.prototype = Yl.prototype;
  function Ml(r, N, O) {
    this.props = r, this.context = N, this.refs = Al, this.updater = O || Ll;
  }
  var _l = Ml.prototype = new Fl();
  _l.constructor = Ml, El(_l, Yl.prototype), _l.isPureReactComponent = !0;
  var Il = Array.isArray;
  function fl() {
  }
  var H = { H: null, A: null, T: null, S: null }, xl = Object.prototype.hasOwnProperty;
  function at(r, N, O) {
    var D = O.ref;
    return {
      $$typeof: f,
      type: r,
      key: N,
      ref: D !== void 0 ? D : null,
      props: O
    };
  }
  function Dt(r, N) {
    return at(r.type, N, r.props);
  }
  function Dl(r) {
    return typeof r == "object" && r !== null && r.$$typeof === f;
  }
  function Tl(r) {
    var N = { "=": "=0", ":": "=2" };
    return "$" + r.replace(/[=:]/g, function(O) {
      return N[O];
    });
  }
  var Ql = /\/+/g;
  function et(r, N) {
    return typeof r == "object" && r !== null && r.key != null ? Tl("" + r.key) : N.toString(36);
  }
  function w(r) {
    switch (r.status) {
      case "fulfilled":
        return r.value;
      case "rejected":
        throw r.reason;
      default:
        switch (typeof r.status == "string" ? r.then(fl, fl) : (r.status = "pending", r.then(
          function(N) {
            r.status === "pending" && (r.status = "fulfilled", r.value = N);
          },
          function(N) {
            r.status === "pending" && (r.status = "rejected", r.reason = N);
          }
        )), r.status) {
          case "fulfilled":
            return r.value;
          case "rejected":
            throw r.reason;
        }
    }
    throw r;
  }
  function b(r, N, O, D, Q) {
    var k = typeof r;
    (k === "undefined" || k === "boolean") && (r = null);
    var ll = !1;
    if (r === null) ll = !0;
    else
      switch (k) {
        case "bigint":
        case "string":
        case "number":
          ll = !0;
          break;
        case "object":
          switch (r.$$typeof) {
            case f:
            case g:
              ll = !0;
              break;
            case V:
              return ll = r._init, b(
                ll(r._payload),
                N,
                O,
                D,
                Q
              );
          }
      }
    if (ll)
      return Q = Q(r), ll = D === "" ? "." + et(r, 0) : D, Il(Q) ? (O = "", ll != null && (O = ll.replace(Ql, "$&/") + "/"), b(Q, N, O, "", function(St) {
        return St;
      })) : Q != null && (Dl(Q) && (Q = Dt(
        Q,
        O + (Q.key == null || r && r.key === Q.key ? "" : ("" + Q.key).replace(
          Ql,
          "$&/"
        ) + "/") + ll
      )), N.push(Q)), 1;
    ll = 0;
    var Zl = D === "" ? "." : D + ":";
    if (Il(r))
      for (var cl = 0; cl < r.length; cl++)
        D = r[cl], k = Zl + et(D, cl), ll += b(
          D,
          N,
          O,
          k,
          Q
        );
    else if (cl = Xl(r), typeof cl == "function")
      for (r = cl.call(r), cl = 0; !(D = r.next()).done; )
        D = D.value, k = Zl + et(D, cl++), ll += b(
          D,
          N,
          O,
          k,
          Q
        );
    else if (k === "object") {
      if (typeof r.then == "function")
        return b(
          w(r),
          N,
          O,
          D,
          Q
        );
      throw N = String(r), Error(
        "Objects are not valid as a React child (found: " + (N === "[object Object]" ? "object with keys {" + Object.keys(r).join(", ") + "}" : N) + "). If you meant to render a collection of children, use an array instead."
      );
    }
    return ll;
  }
  function _(r, N, O) {
    if (r == null) return r;
    var D = [], Q = 0;
    return b(r, D, "", "", function(k) {
      return N.call(O, k, Q++);
    }), D;
  }
  function Y(r) {
    if (r._status === -1) {
      var N = r._result;
      N = N(), N.then(
        function(O) {
          (r._status === 0 || r._status === -1) && (r._status = 1, r._result = O);
        },
        function(O) {
          (r._status === 0 || r._status === -1) && (r._status = 2, r._result = O);
        }
      ), r._status === -1 && (r._status = 0, r._result = N);
    }
    if (r._status === 1) return r._result.default;
    throw r._result;
  }
  var ul = typeof reportError == "function" ? reportError : function(r) {
    if (typeof window == "object" && typeof window.ErrorEvent == "function") {
      var N = new window.ErrorEvent("error", {
        bubbles: !0,
        cancelable: !0,
        message: typeof r == "object" && r !== null && typeof r.message == "string" ? String(r.message) : String(r),
        error: r
      });
      if (!window.dispatchEvent(N)) return;
    } else if (typeof process == "object" && typeof process.emit == "function") {
      process.emit("uncaughtException", r);
      return;
    }
    console.error(r);
  }, sl = {
    map: _,
    forEach: function(r, N, O) {
      _(
        r,
        function() {
          N.apply(this, arguments);
        },
        O
      );
    },
    count: function(r) {
      var N = 0;
      return _(r, function() {
        N++;
      }), N;
    },
    toArray: function(r) {
      return _(r, function(N) {
        return N;
      }) || [];
    },
    only: function(r) {
      if (!Dl(r))
        throw Error(
          "React.Children.only expected to receive a single React element child."
        );
      return r;
    }
  };
  return Z.Activity = j, Z.Children = sl, Z.Component = Yl, Z.Fragment = E, Z.Profiler = R, Z.PureComponent = Ml, Z.StrictMode = o, Z.Suspense = U, Z.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE = H, Z.__COMPILER_RUNTIME = {
    __proto__: null,
    c: function(r) {
      return H.H.useMemoCache(r);
    }
  }, Z.cache = function(r) {
    return function() {
      return r.apply(null, arguments);
    };
  }, Z.cacheSignal = function() {
    return null;
  }, Z.cloneElement = function(r, N, O) {
    if (r == null)
      throw Error(
        "The argument must be a React element, but you passed " + r + "."
      );
    var D = El({}, r.props), Q = r.key;
    if (N != null)
      for (k in N.key !== void 0 && (Q = "" + N.key), N)
        !xl.call(N, k) || k === "key" || k === "__self" || k === "__source" || k === "ref" && N.ref === void 0 || (D[k] = N[k]);
    var k = arguments.length - 2;
    if (k === 1) D.children = O;
    else if (1 < k) {
      for (var ll = Array(k), Zl = 0; Zl < k; Zl++)
        ll[Zl] = arguments[Zl + 2];
      D.children = ll;
    }
    return at(r.type, Q, D);
  }, Z.createContext = function(r) {
    return r = {
      $$typeof: X,
      _currentValue: r,
      _currentValue2: r,
      _threadCount: 0,
      Provider: null,
      Consumer: null
    }, r.Provider = r, r.Consumer = {
      $$typeof: B,
      _context: r
    }, r;
  }, Z.createElement = function(r, N, O) {
    var D, Q = {}, k = null;
    if (N != null)
      for (D in N.key !== void 0 && (k = "" + N.key), N)
        xl.call(N, D) && D !== "key" && D !== "__self" && D !== "__source" && (Q[D] = N[D]);
    var ll = arguments.length - 2;
    if (ll === 1) Q.children = O;
    else if (1 < ll) {
      for (var Zl = Array(ll), cl = 0; cl < ll; cl++)
        Zl[cl] = arguments[cl + 2];
      Q.children = Zl;
    }
    if (r && r.defaultProps)
      for (D in ll = r.defaultProps, ll)
        Q[D] === void 0 && (Q[D] = ll[D]);
    return at(r, k, Q);
  }, Z.createRef = function() {
    return { current: null };
  }, Z.forwardRef = function(r) {
    return { $$typeof: al, render: r };
  }, Z.isValidElement = Dl, Z.lazy = function(r) {
    return {
      $$typeof: V,
      _payload: { _status: -1, _result: r },
      _init: Y
    };
  }, Z.memo = function(r, N) {
    return {
      $$typeof: T,
      type: r,
      compare: N === void 0 ? null : N
    };
  }, Z.startTransition = function(r) {
    var N = H.T, O = {};
    H.T = O;
    try {
      var D = r(), Q = H.S;
      Q !== null && Q(O, D), typeof D == "object" && D !== null && typeof D.then == "function" && D.then(fl, ul);
    } catch (k) {
      ul(k);
    } finally {
      N !== null && O.types !== null && (N.types = O.types), H.T = N;
    }
  }, Z.unstable_useCacheRefresh = function() {
    return H.H.useCacheRefresh();
  }, Z.use = function(r) {
    return H.H.use(r);
  }, Z.useActionState = function(r, N, O) {
    return H.H.useActionState(r, N, O);
  }, Z.useCallback = function(r, N) {
    return H.H.useCallback(r, N);
  }, Z.useContext = function(r) {
    return H.H.useContext(r);
  }, Z.useDebugValue = function() {
  }, Z.useDeferredValue = function(r, N) {
    return H.H.useDeferredValue(r, N);
  }, Z.useEffect = function(r, N) {
    return H.H.useEffect(r, N);
  }, Z.useEffectEvent = function(r) {
    return H.H.useEffectEvent(r);
  }, Z.useId = function() {
    return H.H.useId();
  }, Z.useImperativeHandle = function(r, N, O) {
    return H.H.useImperativeHandle(r, N, O);
  }, Z.useInsertionEffect = function(r, N) {
    return H.H.useInsertionEffect(r, N);
  }, Z.useLayoutEffect = function(r, N) {
    return H.H.useLayoutEffect(r, N);
  }, Z.useMemo = function(r, N) {
    return H.H.useMemo(r, N);
  }, Z.useOptimistic = function(r, N) {
    return H.H.useOptimistic(r, N);
  }, Z.useReducer = function(r, N, O) {
    return H.H.useReducer(r, N, O);
  }, Z.useRef = function(r) {
    return H.H.useRef(r);
  }, Z.useState = function(r) {
    return H.H.useState(r);
  }, Z.useSyncExternalStore = function(r, N, O) {
    return H.H.useSyncExternalStore(
      r,
      N,
      O
    );
  }, Z.useTransition = function() {
    return H.H.useTransition();
  }, Z.version = "19.2.3", Z;
}
var Yr;
function Rf() {
  return Yr || (Yr = 1, Uf.exports = zh()), Uf.exports;
}
var Mf = { exports: {} }, $l = {};
var qr;
function Nh() {
  if (qr) return $l;
  qr = 1;
  var f = Rf();
  function g(U) {
    var T = "https://react.dev/errors/" + U;
    if (1 < arguments.length) {
      T += "?args[]=" + encodeURIComponent(arguments[1]);
      for (var V = 2; V < arguments.length; V++)
        T += "&args[]=" + encodeURIComponent(arguments[V]);
    }
    return "Minified React error #" + U + "; visit " + T + " for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";
  }
  function E() {
  }
  var o = {
    d: {
      f: E,
      r: function() {
        throw Error(g(522));
      },
      D: E,
      C: E,
      L: E,
      m: E,
      X: E,
      S: E,
      M: E
    },
    p: 0,
    findDOMNode: null
  }, R = /* @__PURE__ */ Symbol.for("react.portal");
  function B(U, T, V) {
    var j = 3 < arguments.length && arguments[3] !== void 0 ? arguments[3] : null;
    return {
      $$typeof: R,
      key: j == null ? null : "" + j,
      children: U,
      containerInfo: T,
      implementation: V
    };
  }
  var X = f.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  function al(U, T) {
    if (U === "font") return "";
    if (typeof T == "string")
      return T === "use-credentials" ? T : "";
  }
  return $l.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE = o, $l.createPortal = function(U, T) {
    var V = 2 < arguments.length && arguments[2] !== void 0 ? arguments[2] : null;
    if (!T || T.nodeType !== 1 && T.nodeType !== 9 && T.nodeType !== 11)
      throw Error(g(299));
    return B(U, T, null, V);
  }, $l.flushSync = function(U) {
    var T = X.T, V = o.p;
    try {
      if (X.T = null, o.p = 2, U) return U();
    } finally {
      X.T = T, o.p = V, o.d.f();
    }
  }, $l.preconnect = function(U, T) {
    typeof U == "string" && (T ? (T = T.crossOrigin, T = typeof T == "string" ? T === "use-credentials" ? T : "" : void 0) : T = null, o.d.C(U, T));
  }, $l.prefetchDNS = function(U) {
    typeof U == "string" && o.d.D(U);
  }, $l.preinit = function(U, T) {
    if (typeof U == "string" && T && typeof T.as == "string") {
      var V = T.as, j = al(V, T.crossOrigin), ml = typeof T.integrity == "string" ? T.integrity : void 0, Xl = typeof T.fetchPriority == "string" ? T.fetchPriority : void 0;
      V === "style" ? o.d.S(
        U,
        typeof T.precedence == "string" ? T.precedence : void 0,
        {
          crossOrigin: j,
          integrity: ml,
          fetchPriority: Xl
        }
      ) : V === "script" && o.d.X(U, {
        crossOrigin: j,
        integrity: ml,
        fetchPriority: Xl,
        nonce: typeof T.nonce == "string" ? T.nonce : void 0
      });
    }
  }, $l.preinitModule = function(U, T) {
    if (typeof U == "string")
      if (typeof T == "object" && T !== null) {
        if (T.as == null || T.as === "script") {
          var V = al(
            T.as,
            T.crossOrigin
          );
          o.d.M(U, {
            crossOrigin: V,
            integrity: typeof T.integrity == "string" ? T.integrity : void 0,
            nonce: typeof T.nonce == "string" ? T.nonce : void 0
          });
        }
      } else T == null && o.d.M(U);
  }, $l.preload = function(U, T) {
    if (typeof U == "string" && typeof T == "object" && T !== null && typeof T.as == "string") {
      var V = T.as, j = al(V, T.crossOrigin);
      o.d.L(U, V, {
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
  }, $l.preloadModule = function(U, T) {
    if (typeof U == "string")
      if (T) {
        var V = al(T.as, T.crossOrigin);
        o.d.m(U, {
          as: typeof T.as == "string" && T.as !== "script" ? T.as : void 0,
          crossOrigin: V,
          integrity: typeof T.integrity == "string" ? T.integrity : void 0
        });
      } else o.d.m(U);
  }, $l.requestFormReset = function(U) {
    o.d.r(U);
  }, $l.unstable_batchedUpdates = function(U, T) {
    return U(T);
  }, $l.useFormState = function(U, T, V) {
    return X.H.useFormState(U, T, V);
  }, $l.useFormStatus = function() {
    return X.H.useHostTransitionStatus();
  }, $l.version = "19.2.3", $l;
}
var Gr;
function _h() {
  if (Gr) return Mf.exports;
  Gr = 1;
  function f() {
    if (!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ > "u" || typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE != "function"))
      try {
        __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(f);
      } catch (g) {
        console.error(g);
      }
  }
  return f(), Mf.exports = Nh(), Mf.exports;
}
var Xr;
function Oh() {
  if (Xr) return Yn;
  Xr = 1;
  var f = Th(), g = Rf(), E = _h();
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
  function al(l) {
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
  function V(l) {
    var t = l.tag;
    if (t === 5 || t === 26 || t === 27 || t === 6) return l;
    for (l = l.child; l !== null; ) {
      if (t = V(l), t !== null) return t;
      l = l.sibling;
    }
    return null;
  }
  var j = Object.assign, ml = /* @__PURE__ */ Symbol.for("react.element"), Xl = /* @__PURE__ */ Symbol.for("react.transitional.element"), Ll = /* @__PURE__ */ Symbol.for("react.portal"), El = /* @__PURE__ */ Symbol.for("react.fragment"), Al = /* @__PURE__ */ Symbol.for("react.strict_mode"), Yl = /* @__PURE__ */ Symbol.for("react.profiler"), Fl = /* @__PURE__ */ Symbol.for("react.consumer"), Ml = /* @__PURE__ */ Symbol.for("react.context"), _l = /* @__PURE__ */ Symbol.for("react.forward_ref"), Il = /* @__PURE__ */ Symbol.for("react.suspense"), fl = /* @__PURE__ */ Symbol.for("react.suspense_list"), H = /* @__PURE__ */ Symbol.for("react.memo"), xl = /* @__PURE__ */ Symbol.for("react.lazy"), at = /* @__PURE__ */ Symbol.for("react.activity"), Dt = /* @__PURE__ */ Symbol.for("react.memo_cache_sentinel"), Dl = Symbol.iterator;
  function Tl(l) {
    return l === null || typeof l != "object" ? null : (l = Dl && l[Dl] || l["@@iterator"], typeof l == "function" ? l : null);
  }
  var Ql = /* @__PURE__ */ Symbol.for("react.client.reference");
  function et(l) {
    if (l == null) return null;
    if (typeof l == "function")
      return l.$$typeof === Ql ? null : l.displayName || l.name || null;
    if (typeof l == "string") return l;
    switch (l) {
      case El:
        return "Fragment";
      case Yl:
        return "Profiler";
      case Al:
        return "StrictMode";
      case Il:
        return "Suspense";
      case fl:
        return "SuspenseList";
      case at:
        return "Activity";
    }
    if (typeof l == "object")
      switch (l.$$typeof) {
        case Ll:
          return "Portal";
        case Ml:
          return l.displayName || "Context";
        case Fl:
          return (l._context.displayName || "Context") + ".Consumer";
        case _l:
          var t = l.render;
          return l = l.displayName, l || (l = t.displayName || t.name || "", l = l !== "" ? "ForwardRef(" + l + ")" : "ForwardRef"), l;
        case H:
          return t = l.displayName || null, t !== null ? t : et(l.type) || "Memo";
        case xl:
          t = l._payload, l = l._init;
          try {
            return et(l(t));
          } catch {
          }
      }
    return null;
  }
  var w = Array.isArray, b = g.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE, _ = E.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE, Y = {
    pending: !1,
    data: null,
    method: null,
    action: null
  }, ul = [], sl = -1;
  function r(l) {
    return { current: l };
  }
  function N(l) {
    0 > sl || (l.current = ul[sl], ul[sl] = null, sl--);
  }
  function O(l, t) {
    sl++, ul[sl] = l.current, l.current = t;
  }
  var D = r(null), Q = r(null), k = r(null), ll = r(null);
  function Zl(l, t) {
    switch (O(k, t), O(Q, l), O(D, null), t.nodeType) {
      case 9:
      case 11:
        l = (l = t.documentElement) && (l = l.namespaceURI) ? ar(l) : 0;
        break;
      default:
        if (l = t.tagName, t = t.namespaceURI)
          t = ar(t), l = er(t, l);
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
    N(D), O(D, l);
  }
  function cl() {
    N(D), N(Q), N(k);
  }
  function St(l) {
    l.memoizedState !== null && O(ll, l);
    var t = D.current, a = er(t, l.type);
    t !== a && (O(Q, l), O(D, a));
  }
  function Ma(l) {
    Q.current === l && (N(D), N(Q)), ll.current === l && (N(ll), Cn._currentValue = Y);
  }
  var Xe, Pa;
  function Rt(l) {
    if (Xe === void 0)
      try {
        throw Error();
      } catch (a) {
        var t = a.stack.trim().match(/\n( *(at )?)/);
        Xe = t && t[1] || "", Pa = -1 < a.stack.indexOf(`
    at`) ? " (<anonymous>)" : -1 < a.stack.indexOf("@") ? "@unknown:0:0" : "";
      }
    return `
` + Xe + l + Pa;
  }
  var Da = !1;
  function le(l, t) {
    if (!l || Da) return "";
    Da = !0;
    var a = Error.prepareStackTrace;
    Error.prepareStackTrace = void 0;
    try {
      var e = {
        DetermineComponentFrameRoot: function() {
          try {
            if (t) {
              var z = function() {
                throw Error();
              };
              if (Object.defineProperty(z.prototype, "props", {
                set: function() {
                  throw Error();
                }
              }), typeof Reflect == "object" && Reflect.construct) {
                try {
                  Reflect.construct(z, []);
                } catch (S) {
                  var p = S;
                }
                Reflect.construct(l, [], z);
              } else {
                try {
                  z.call();
                } catch (S) {
                  p = S;
                }
                l.call(z.prototype);
              }
            } else {
              try {
                throw Error();
              } catch (S) {
                p = S;
              }
              (z = l()) && typeof z.catch == "function" && z.catch(function() {
              });
            }
          } catch (S) {
            if (S && p && typeof S.stack == "string")
              return [S.stack, p.stack];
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
`), v = c.split(`
`);
        for (n = e = 0; e < s.length && !s[e].includes("DetermineComponentFrameRoot"); )
          e++;
        for (; n < v.length && !v[n].includes(
          "DetermineComponentFrameRoot"
        ); )
          n++;
        if (e === s.length || n === v.length)
          for (e = s.length - 1, n = v.length - 1; 1 <= e && 0 <= n && s[e] !== v[n]; )
            n--;
        for (; 1 <= e && 0 <= n; e--, n--)
          if (s[e] !== v[n]) {
            if (e !== 1 || n !== 1)
              do
                if (e--, n--, 0 > n || s[e] !== v[n]) {
                  var A = `
` + s[e].replace(" at new ", " at ");
                  return l.displayName && A.includes("<anonymous>") && (A = A.replace("<anonymous>", l.displayName)), A;
                }
              while (1 <= e && 0 <= n);
            break;
          }
      }
    } finally {
      Da = !1, Error.prepareStackTrace = a;
    }
    return (a = l ? l.displayName || l.name : "") ? Rt(a) : "";
  }
  function Xn(l, t) {
    switch (l.tag) {
      case 26:
      case 27:
      case 5:
        return Rt(l.type);
      case 16:
        return Rt("Lazy");
      case 13:
        return l.child !== t && t !== null ? Rt("Suspense Fallback") : Rt("Suspense");
      case 19:
        return Rt("SuspenseList");
      case 0:
      case 15:
        return le(l.type, !1);
      case 11:
        return le(l.type.render, !1);
      case 1:
        return le(l.type, !0);
      case 31:
        return Rt("Activity");
      default:
        return "";
    }
  }
  function Qn(l) {
    try {
      var t = "", a = null;
      do
        t += Xn(l, a), a = l, l = l.return;
      while (l);
      return t;
    } catch (e) {
      return `
Error generating stack: ` + e.message + `
` + e.stack;
    }
  }
  var Gt = Object.prototype.hasOwnProperty, Qe = f.unstable_scheduleCallback, Ra = f.unstable_cancelCallback, G = f.unstable_shouldYield, Ze = f.unstable_requestPaint, Pl = f.unstable_now, Zn = f.unstable_getCurrentPriorityLevel, Vn = f.unstable_ImmediatePriority, jf = f.unstable_UserBlockingPriority, Kn = f.unstable_NormalPriority, a0 = f.unstable_LowPriority, Hf = f.unstable_IdlePriority, e0 = f.log, n0 = f.unstable_setDisableYieldValue, Ve = null, dt = null;
  function ua(l) {
    if (typeof e0 == "function" && n0(l), dt && typeof dt.setStrictMode == "function")
      try {
        dt.setStrictMode(Ve, l);
      } catch {
      }
  }
  var rt = Math.clz32 ? Math.clz32 : c0, u0 = Math.log, i0 = Math.LN2;
  function c0(l) {
    return l >>>= 0, l === 0 ? 32 : 31 - (u0(l) / i0 | 0) | 0;
  }
  var wn = 256, Jn = 262144, kn = 4194304;
  function Ca(l) {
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
  function Wn(l, t, a) {
    var e = l.pendingLanes;
    if (e === 0) return 0;
    var n = 0, u = l.suspendedLanes, i = l.pingedLanes;
    l = l.warmLanes;
    var c = e & 134217727;
    return c !== 0 ? (e = c & ~u, e !== 0 ? n = Ca(e) : (i &= c, i !== 0 ? n = Ca(i) : a || (a = c & ~l, a !== 0 && (n = Ca(a))))) : (c = e & ~u, c !== 0 ? n = Ca(c) : i !== 0 ? n = Ca(i) : a || (a = e & ~l, a !== 0 && (n = Ca(a)))), n === 0 ? 0 : t !== 0 && t !== n && (t & u) === 0 && (u = n & -n, a = t & -t, u >= a || u === 32 && (a & 4194048) !== 0) ? t : n;
  }
  function Ke(l, t) {
    return (l.pendingLanes & ~(l.suspendedLanes & ~l.pingedLanes) & t) === 0;
  }
  function f0(l, t) {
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
  function Lf() {
    var l = kn;
    return kn <<= 1, (kn & 62914560) === 0 && (kn = 4194304), l;
  }
  function ri(l) {
    for (var t = [], a = 0; 31 > a; a++) t.push(l);
    return t;
  }
  function we(l, t) {
    l.pendingLanes |= t, t !== 268435456 && (l.suspendedLanes = 0, l.pingedLanes = 0, l.warmLanes = 0);
  }
  function s0(l, t, a, e, n, u) {
    var i = l.pendingLanes;
    l.pendingLanes = a, l.suspendedLanes = 0, l.pingedLanes = 0, l.warmLanes = 0, l.expiredLanes &= a, l.entangledLanes &= a, l.errorRecoveryDisabledLanes &= a, l.shellSuspendCounter = 0;
    var c = l.entanglements, s = l.expirationTimes, v = l.hiddenUpdates;
    for (a = i & ~a; 0 < a; ) {
      var A = 31 - rt(a), z = 1 << A;
      c[A] = 0, s[A] = -1;
      var p = v[A];
      if (p !== null)
        for (v[A] = null, A = 0; A < p.length; A++) {
          var S = p[A];
          S !== null && (S.lane &= -536870913);
        }
      a &= ~z;
    }
    e !== 0 && Bf(l, e, 0), u !== 0 && n === 0 && l.tag !== 0 && (l.suspendedLanes |= u & ~(i & ~t));
  }
  function Bf(l, t, a) {
    l.pendingLanes |= t, l.suspendedLanes &= ~t;
    var e = 31 - rt(t);
    l.entangledLanes |= t, l.entanglements[e] = l.entanglements[e] | 1073741824 | a & 261930;
  }
  function Yf(l, t) {
    var a = l.entangledLanes |= t;
    for (l = l.entanglements; a; ) {
      var e = 31 - rt(a), n = 1 << e;
      n & t | l[e] & t && (l[e] |= t), a &= ~n;
    }
  }
  function qf(l, t) {
    var a = t & -t;
    return a = (a & 42) !== 0 ? 1 : mi(a), (a & (l.suspendedLanes | t)) !== 0 ? 0 : a;
  }
  function mi(l) {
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
  function hi(l) {
    return l &= -l, 2 < l ? 8 < l ? (l & 134217727) !== 0 ? 32 : 268435456 : 8 : 2;
  }
  function Gf() {
    var l = _.p;
    return l !== 0 ? l : (l = window.event, l === void 0 ? 32 : Nr(l.type));
  }
  function Xf(l, t) {
    var a = _.p;
    try {
      return _.p = l, t();
    } finally {
      _.p = a;
    }
  }
  var ia = Math.random().toString(36).slice(2), Vl = "__reactFiber$" + ia, nt = "__reactProps$" + ia, te = "__reactContainer$" + ia, yi = "__reactEvents$" + ia, o0 = "__reactListeners$" + ia, d0 = "__reactHandles$" + ia, Qf = "__reactResources$" + ia, Je = "__reactMarker$" + ia;
  function vi(l) {
    delete l[Vl], delete l[nt], delete l[yi], delete l[o0], delete l[d0];
  }
  function ae(l) {
    var t = l[Vl];
    if (t) return t;
    for (var a = l.parentNode; a; ) {
      if (t = a[te] || a[Vl]) {
        if (a = t.alternate, t.child !== null || a !== null && a.child !== null)
          for (l = or(l); l !== null; ) {
            if (a = l[Vl]) return a;
            l = or(l);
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
  function ke(l) {
    var t = l.tag;
    if (t === 5 || t === 26 || t === 27 || t === 6) return l.stateNode;
    throw Error(o(33));
  }
  function ne(l) {
    var t = l[Qf];
    return t || (t = l[Qf] = { hoistableStyles: /* @__PURE__ */ new Map(), hoistableScripts: /* @__PURE__ */ new Map() }), t;
  }
  function ql(l) {
    l[Je] = !0;
  }
  var Zf = /* @__PURE__ */ new Set(), Vf = {};
  function ja(l, t) {
    ue(l, t), ue(l + "Capture", t);
  }
  function ue(l, t) {
    for (Vf[l] = t, l = 0; l < t.length; l++)
      Zf.add(t[l]);
  }
  var r0 = RegExp(
    "^[:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD][:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]*$"
  ), Kf = {}, wf = {};
  function m0(l) {
    return Gt.call(wf, l) ? !0 : Gt.call(Kf, l) ? !1 : r0.test(l) ? wf[l] = !0 : (Kf[l] = !0, !1);
  }
  function $n(l, t, a) {
    if (m0(t))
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
  function Fn(l, t, a) {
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
  function Xt(l, t, a, e) {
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
  function Et(l) {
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
  function Jf(l) {
    var t = l.type;
    return (l = l.nodeName) && l.toLowerCase() === "input" && (t === "checkbox" || t === "radio");
  }
  function h0(l, t, a) {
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
      var t = Jf(l) ? "checked" : "value";
      l._valueTracker = h0(
        l,
        t,
        "" + l[t]
      );
    }
  }
  function kf(l) {
    if (!l) return !1;
    var t = l._valueTracker;
    if (!t) return !0;
    var a = t.getValue(), e = "";
    return l && (e = Jf(l) ? l.checked ? "true" : "false" : l.value), l = e, l !== a ? (t.setValue(l), !0) : !1;
  }
  function In(l) {
    if (l = l || (typeof document < "u" ? document : void 0), typeof l > "u") return null;
    try {
      return l.activeElement || l.body;
    } catch {
      return l.body;
    }
  }
  var y0 = /[\n"\\]/g;
  function At(l) {
    return l.replace(
      y0,
      function(t) {
        return "\\" + t.charCodeAt(0).toString(16) + " ";
      }
    );
  }
  function gi(l, t, a, e, n, u, i, c) {
    l.name = "", i != null && typeof i != "function" && typeof i != "symbol" && typeof i != "boolean" ? l.type = i : l.removeAttribute("type"), t != null ? i === "number" ? (t === 0 && l.value === "" || l.value != t) && (l.value = "" + Et(t)) : l.value !== "" + Et(t) && (l.value = "" + Et(t)) : i !== "submit" && i !== "reset" || l.removeAttribute("value"), t != null ? bi(l, i, Et(t)) : a != null ? bi(l, i, Et(a)) : e != null && l.removeAttribute("value"), n == null && u != null && (l.defaultChecked = !!u), n != null && (l.checked = n && typeof n != "function" && typeof n != "symbol"), c != null && typeof c != "function" && typeof c != "symbol" && typeof c != "boolean" ? l.name = "" + Et(c) : l.removeAttribute("name");
  }
  function Wf(l, t, a, e, n, u, i, c) {
    if (u != null && typeof u != "function" && typeof u != "symbol" && typeof u != "boolean" && (l.type = u), t != null || a != null) {
      if (!(u !== "submit" && u !== "reset" || t != null)) {
        pi(l);
        return;
      }
      a = a != null ? "" + Et(a) : "", t = t != null ? "" + Et(t) : a, c || t === l.value || (l.value = t), l.defaultValue = t;
    }
    e = e ?? n, e = typeof e != "function" && typeof e != "symbol" && !!e, l.checked = c ? l.checked : !!e, l.defaultChecked = !!e, i != null && typeof i != "function" && typeof i != "symbol" && typeof i != "boolean" && (l.name = i), pi(l);
  }
  function bi(l, t, a) {
    t === "number" && In(l.ownerDocument) === l || l.defaultValue === "" + a || (l.defaultValue = "" + a);
  }
  function ie(l, t, a, e) {
    if (l = l.options, t) {
      t = {};
      for (var n = 0; n < a.length; n++)
        t["$" + a[n]] = !0;
      for (a = 0; a < l.length; a++)
        n = t.hasOwnProperty("$" + l[a].value), l[a].selected !== n && (l[a].selected = n), n && e && (l[a].defaultSelected = !0);
    } else {
      for (a = "" + Et(a), t = null, n = 0; n < l.length; n++) {
        if (l[n].value === a) {
          l[n].selected = !0, e && (l[n].defaultSelected = !0);
          return;
        }
        t !== null || l[n].disabled || (t = l[n]);
      }
      t !== null && (t.selected = !0);
    }
  }
  function $f(l, t, a) {
    if (t != null && (t = "" + Et(t), t !== l.value && (l.value = t), a == null)) {
      l.defaultValue !== t && (l.defaultValue = t);
      return;
    }
    l.defaultValue = a != null ? "" + Et(a) : "";
  }
  function Ff(l, t, a, e) {
    if (t == null) {
      if (e != null) {
        if (a != null) throw Error(o(92));
        if (w(e)) {
          if (1 < e.length) throw Error(o(93));
          e = e[0];
        }
        a = e;
      }
      a == null && (a = ""), t = a;
    }
    a = Et(t), l.defaultValue = a, e = l.textContent, e === a && e !== "" && e !== null && (l.value = e), pi(l);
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
  var v0 = new Set(
    "animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup boxOrdinalGroup columnCount columns flex flexGrow flexPositive flexShrink flexNegative flexOrder gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight lineClamp lineHeight opacity order orphans scale tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth MozAnimationIterationCount MozBoxFlex MozBoxFlexGroup MozLineClamp msAnimationIterationCount msFlex msZoom msFlexGrow msFlexNegative msFlexOrder msFlexPositive msFlexShrink msGridColumn msGridColumnSpan msGridRow msGridRowSpan WebkitAnimationIterationCount WebkitBoxFlex WebKitBoxFlexGroup WebkitBoxOrdinalGroup WebkitColumnCount WebkitColumns WebkitFlex WebkitFlexGrow WebkitFlexPositive WebkitFlexShrink WebkitLineClamp".split(
      " "
    )
  );
  function If(l, t, a) {
    var e = t.indexOf("--") === 0;
    a == null || typeof a == "boolean" || a === "" ? e ? l.setProperty(t, "") : t === "float" ? l.cssFloat = "" : l[t] = "" : e ? l.setProperty(t, a) : typeof a != "number" || a === 0 || v0.has(t) ? t === "float" ? l.cssFloat = a : l[t] = ("" + a).trim() : l[t] = a + "px";
  }
  function Pf(l, t, a) {
    if (t != null && typeof t != "object")
      throw Error(o(62));
    if (l = l.style, a != null) {
      for (var e in a)
        !a.hasOwnProperty(e) || t != null && t.hasOwnProperty(e) || (e.indexOf("--") === 0 ? l.setProperty(e, "") : e === "float" ? l.cssFloat = "" : l[e] = "");
      for (var n in t)
        e = t[n], t.hasOwnProperty(n) && a[n] !== e && If(l, n, e);
    } else
      for (var u in t)
        t.hasOwnProperty(u) && If(l, u, t[u]);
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
  var p0 = /* @__PURE__ */ new Map([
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
  ]), g0 = /^[\u0000-\u001F ]*j[\r\n\t]*a[\r\n\t]*v[\r\n\t]*a[\r\n\t]*s[\r\n\t]*c[\r\n\t]*r[\r\n\t]*i[\r\n\t]*p[\r\n\t]*t[\r\n\t]*:/i;
  function Pn(l) {
    return g0.test("" + l) ? "javascript:throw new Error('React has blocked a javascript: URL as a security precaution.')" : l;
  }
  function Qt() {
  }
  var Ei = null;
  function Ai(l) {
    return l = l.target || l.srcElement || window, l.correspondingUseElement && (l = l.correspondingUseElement), l.nodeType === 3 ? l.parentNode : l;
  }
  var fe = null, se = null;
  function ls(l) {
    var t = ee(l);
    if (t && (l = t.stateNode)) {
      var a = l[nt] || null;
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
              'input[name="' + At(
                "" + t
              ) + '"][type="radio"]'
            ), t = 0; t < a.length; t++) {
              var e = a[t];
              if (e !== l && e.form === l.form) {
                var n = e[nt] || null;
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
              e = a[t], e.form === l.form && kf(e);
          }
          break l;
        case "textarea":
          $f(l, a.value, a.defaultValue);
          break l;
        case "select":
          t = a.value, t != null && ie(l, !!a.multiple, t, !1);
      }
    }
  }
  var xi = !1;
  function ts(l, t, a) {
    if (xi) return l(t, a);
    xi = !0;
    try {
      var e = l(t);
      return e;
    } finally {
      if (xi = !1, (fe !== null || se !== null) && (Gu(), fe && (t = fe, l = se, se = fe = null, ls(t), l)))
        for (t = 0; t < l.length; t++) ls(l[t]);
    }
  }
  function We(l, t) {
    var a = l.stateNode;
    if (a === null) return null;
    var e = a[nt] || null;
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
  var Zt = !(typeof window > "u" || typeof window.document > "u" || typeof window.document.createElement > "u"), Ti = !1;
  if (Zt)
    try {
      var $e = {};
      Object.defineProperty($e, "passive", {
        get: function() {
          Ti = !0;
        }
      }), window.addEventListener("test", $e, $e), window.removeEventListener("test", $e, $e);
    } catch {
      Ti = !1;
    }
  var ca = null, zi = null, lu = null;
  function as() {
    if (lu) return lu;
    var l, t = zi, a = t.length, e, n = "value" in ca ? ca.value : ca.textContent, u = n.length;
    for (l = 0; l < a && t[l] === n[l]; l++) ;
    var i = a - l;
    for (e = 1; e <= i && t[a - e] === n[u - e]; e++) ;
    return lu = n.slice(l, 1 < e ? 1 - e : void 0);
  }
  function tu(l) {
    var t = l.keyCode;
    return "charCode" in l ? (l = l.charCode, l === 0 && t === 13 && (l = 13)) : l = t, l === 10 && (l = 13), 32 <= l || l === 13 ? l : 0;
  }
  function au() {
    return !0;
  }
  function es() {
    return !1;
  }
  function ut(l) {
    function t(a, e, n, u, i) {
      this._reactName = a, this._targetInst = n, this.type = e, this.nativeEvent = u, this.target = i, this.currentTarget = null;
      for (var c in l)
        l.hasOwnProperty(c) && (a = l[c], this[c] = a ? a(u) : u[c]);
      return this.isDefaultPrevented = (u.defaultPrevented != null ? u.defaultPrevented : u.returnValue === !1) ? au : es, this.isPropagationStopped = es, this;
    }
    return j(t.prototype, {
      preventDefault: function() {
        this.defaultPrevented = !0;
        var a = this.nativeEvent;
        a && (a.preventDefault ? a.preventDefault() : typeof a.returnValue != "unknown" && (a.returnValue = !1), this.isDefaultPrevented = au);
      },
      stopPropagation: function() {
        var a = this.nativeEvent;
        a && (a.stopPropagation ? a.stopPropagation() : typeof a.cancelBubble != "unknown" && (a.cancelBubble = !0), this.isPropagationStopped = au);
      },
      persist: function() {
      },
      isPersistent: au
    }), t;
  }
  var Ha = {
    eventPhase: 0,
    bubbles: 0,
    cancelable: 0,
    timeStamp: function(l) {
      return l.timeStamp || Date.now();
    },
    defaultPrevented: 0,
    isTrusted: 0
  }, eu = ut(Ha), Fe = j({}, Ha, { view: 0, detail: 0 }), b0 = ut(Fe), Ni, _i, Ie, nu = j({}, Fe, {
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
      return "movementX" in l ? l.movementX : (l !== Ie && (Ie && l.type === "mousemove" ? (Ni = l.screenX - Ie.screenX, _i = l.screenY - Ie.screenY) : _i = Ni = 0, Ie = l), Ni);
    },
    movementY: function(l) {
      return "movementY" in l ? l.movementY : _i;
    }
  }), ns = ut(nu), S0 = j({}, nu, { dataTransfer: 0 }), E0 = ut(S0), A0 = j({}, Fe, { relatedTarget: 0 }), Oi = ut(A0), x0 = j({}, Ha, {
    animationName: 0,
    elapsedTime: 0,
    pseudoElement: 0
  }), T0 = ut(x0), z0 = j({}, Ha, {
    clipboardData: function(l) {
      return "clipboardData" in l ? l.clipboardData : window.clipboardData;
    }
  }), N0 = ut(z0), _0 = j({}, Ha, { data: 0 }), us = ut(_0), O0 = {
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
  }, U0 = {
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
  }, M0 = {
    Alt: "altKey",
    Control: "ctrlKey",
    Meta: "metaKey",
    Shift: "shiftKey"
  };
  function D0(l) {
    var t = this.nativeEvent;
    return t.getModifierState ? t.getModifierState(l) : (l = M0[l]) ? !!t[l] : !1;
  }
  function Ui() {
    return D0;
  }
  var R0 = j({}, Fe, {
    key: function(l) {
      if (l.key) {
        var t = O0[l.key] || l.key;
        if (t !== "Unidentified") return t;
      }
      return l.type === "keypress" ? (l = tu(l), l === 13 ? "Enter" : String.fromCharCode(l)) : l.type === "keydown" || l.type === "keyup" ? U0[l.keyCode] || "Unidentified" : "";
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
      return l.type === "keypress" ? tu(l) : 0;
    },
    keyCode: function(l) {
      return l.type === "keydown" || l.type === "keyup" ? l.keyCode : 0;
    },
    which: function(l) {
      return l.type === "keypress" ? tu(l) : l.type === "keydown" || l.type === "keyup" ? l.keyCode : 0;
    }
  }), C0 = ut(R0), j0 = j({}, nu, {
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
  }), is = ut(j0), H0 = j({}, Fe, {
    touches: 0,
    targetTouches: 0,
    changedTouches: 0,
    altKey: 0,
    metaKey: 0,
    ctrlKey: 0,
    shiftKey: 0,
    getModifierState: Ui
  }), L0 = ut(H0), B0 = j({}, Ha, {
    propertyName: 0,
    elapsedTime: 0,
    pseudoElement: 0
  }), Y0 = ut(B0), q0 = j({}, nu, {
    deltaX: function(l) {
      return "deltaX" in l ? l.deltaX : "wheelDeltaX" in l ? -l.wheelDeltaX : 0;
    },
    deltaY: function(l) {
      return "deltaY" in l ? l.deltaY : "wheelDeltaY" in l ? -l.wheelDeltaY : "wheelDelta" in l ? -l.wheelDelta : 0;
    },
    deltaZ: 0,
    deltaMode: 0
  }), G0 = ut(q0), X0 = j({}, Ha, {
    newState: 0,
    oldState: 0
  }), Q0 = ut(X0), Z0 = [9, 13, 27, 32], Mi = Zt && "CompositionEvent" in window, Pe = null;
  Zt && "documentMode" in document && (Pe = document.documentMode);
  var V0 = Zt && "TextEvent" in window && !Pe, cs = Zt && (!Mi || Pe && 8 < Pe && 11 >= Pe), fs = " ", ss = !1;
  function os(l, t) {
    switch (l) {
      case "keyup":
        return Z0.indexOf(t.keyCode) !== -1;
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
  function ds(l) {
    return l = l.detail, typeof l == "object" && "data" in l ? l.data : null;
  }
  var oe = !1;
  function K0(l, t) {
    switch (l) {
      case "compositionend":
        return ds(t);
      case "keypress":
        return t.which !== 32 ? null : (ss = !0, fs);
      case "textInput":
        return l = t.data, l === fs && ss ? null : l;
      default:
        return null;
    }
  }
  function w0(l, t) {
    if (oe)
      return l === "compositionend" || !Mi && os(l, t) ? (l = as(), lu = zi = ca = null, oe = !1, l) : null;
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
        return cs && t.locale !== "ko" ? null : t.data;
      default:
        return null;
    }
  }
  var J0 = {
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
    return t === "input" ? !!J0[l.type] : t === "textarea";
  }
  function ms(l, t, a, e) {
    fe ? se ? se.push(e) : se = [e] : fe = e, t = Ju(t, "onChange"), 0 < t.length && (a = new eu(
      "onChange",
      "change",
      null,
      a,
      e
    ), l.push({ event: a, listeners: t }));
  }
  var ln = null, tn = null;
  function k0(l) {
    $d(l, 0);
  }
  function uu(l) {
    var t = ke(l);
    if (kf(t)) return l;
  }
  function hs(l, t) {
    if (l === "change") return t;
  }
  var ys = !1;
  if (Zt) {
    var Di;
    if (Zt) {
      var Ri = "oninput" in document;
      if (!Ri) {
        var vs = document.createElement("div");
        vs.setAttribute("oninput", "return;"), Ri = typeof vs.oninput == "function";
      }
      Di = Ri;
    } else Di = !1;
    ys = Di && (!document.documentMode || 9 < document.documentMode);
  }
  function ps() {
    ln && (ln.detachEvent("onpropertychange", gs), tn = ln = null);
  }
  function gs(l) {
    if (l.propertyName === "value" && uu(tn)) {
      var t = [];
      ms(
        t,
        tn,
        l,
        Ai(l)
      ), ts(k0, t);
    }
  }
  function W0(l, t, a) {
    l === "focusin" ? (ps(), ln = t, tn = a, ln.attachEvent("onpropertychange", gs)) : l === "focusout" && ps();
  }
  function $0(l) {
    if (l === "selectionchange" || l === "keyup" || l === "keydown")
      return uu(tn);
  }
  function F0(l, t) {
    if (l === "click") return uu(t);
  }
  function I0(l, t) {
    if (l === "input" || l === "change")
      return uu(t);
  }
  function P0(l, t) {
    return l === t && (l !== 0 || 1 / l === 1 / t) || l !== l && t !== t;
  }
  var mt = typeof Object.is == "function" ? Object.is : P0;
  function an(l, t) {
    if (mt(l, t)) return !0;
    if (typeof l != "object" || l === null || typeof t != "object" || t === null)
      return !1;
    var a = Object.keys(l), e = Object.keys(t);
    if (a.length !== e.length) return !1;
    for (e = 0; e < a.length; e++) {
      var n = a[e];
      if (!Gt.call(t, n) || !mt(l[n], t[n]))
        return !1;
    }
    return !0;
  }
  function bs(l) {
    for (; l && l.firstChild; ) l = l.firstChild;
    return l;
  }
  function Ss(l, t) {
    var a = bs(l);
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
      a = bs(a);
    }
  }
  function Es(l, t) {
    return l && t ? l === t ? !0 : l && l.nodeType === 3 ? !1 : t && t.nodeType === 3 ? Es(l, t.parentNode) : "contains" in l ? l.contains(t) : l.compareDocumentPosition ? !!(l.compareDocumentPosition(t) & 16) : !1 : !1;
  }
  function As(l) {
    l = l != null && l.ownerDocument != null && l.ownerDocument.defaultView != null ? l.ownerDocument.defaultView : window;
    for (var t = In(l.document); t instanceof l.HTMLIFrameElement; ) {
      try {
        var a = typeof t.contentWindow.location.href == "string";
      } catch {
        a = !1;
      }
      if (a) l = t.contentWindow;
      else break;
      t = In(l.document);
    }
    return t;
  }
  function Ci(l) {
    var t = l && l.nodeName && l.nodeName.toLowerCase();
    return t && (t === "input" && (l.type === "text" || l.type === "search" || l.type === "tel" || l.type === "url" || l.type === "password") || t === "textarea" || l.contentEditable === "true");
  }
  var lm = Zt && "documentMode" in document && 11 >= document.documentMode, de = null, ji = null, en = null, Hi = !1;
  function xs(l, t, a) {
    var e = a.window === a ? a.document : a.nodeType === 9 ? a : a.ownerDocument;
    Hi || de == null || de !== In(e) || (e = de, "selectionStart" in e && Ci(e) ? e = { start: e.selectionStart, end: e.selectionEnd } : (e = (e.ownerDocument && e.ownerDocument.defaultView || window).getSelection(), e = {
      anchorNode: e.anchorNode,
      anchorOffset: e.anchorOffset,
      focusNode: e.focusNode,
      focusOffset: e.focusOffset
    }), en && an(en, e) || (en = e, e = Ju(ji, "onSelect"), 0 < e.length && (t = new eu(
      "onSelect",
      "select",
      null,
      t,
      a
    ), l.push({ event: t, listeners: e }), t.target = de)));
  }
  function La(l, t) {
    var a = {};
    return a[l.toLowerCase()] = t.toLowerCase(), a["Webkit" + l] = "webkit" + t, a["Moz" + l] = "moz" + t, a;
  }
  var re = {
    animationend: La("Animation", "AnimationEnd"),
    animationiteration: La("Animation", "AnimationIteration"),
    animationstart: La("Animation", "AnimationStart"),
    transitionrun: La("Transition", "TransitionRun"),
    transitionstart: La("Transition", "TransitionStart"),
    transitioncancel: La("Transition", "TransitionCancel"),
    transitionend: La("Transition", "TransitionEnd")
  }, Li = {}, Ts = {};
  Zt && (Ts = document.createElement("div").style, "AnimationEvent" in window || (delete re.animationend.animation, delete re.animationiteration.animation, delete re.animationstart.animation), "TransitionEvent" in window || delete re.transitionend.transition);
  function Ba(l) {
    if (Li[l]) return Li[l];
    if (!re[l]) return l;
    var t = re[l], a;
    for (a in t)
      if (t.hasOwnProperty(a) && a in Ts)
        return Li[l] = t[a];
    return l;
  }
  var zs = Ba("animationend"), Ns = Ba("animationiteration"), _s = Ba("animationstart"), tm = Ba("transitionrun"), am = Ba("transitionstart"), em = Ba("transitioncancel"), Os = Ba("transitionend"), Us = /* @__PURE__ */ new Map(), Bi = "abort auxClick beforeToggle cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(
    " "
  );
  Bi.push("scrollEnd");
  function Ct(l, t) {
    Us.set(l, t), ja(t, [l]);
  }
  var iu = typeof reportError == "function" ? reportError : function(l) {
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
  }, xt = [], me = 0, Yi = 0;
  function cu() {
    for (var l = me, t = Yi = me = 0; t < l; ) {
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
      u !== 0 && Ms(a, n, u);
    }
  }
  function fu(l, t, a, e) {
    xt[me++] = l, xt[me++] = t, xt[me++] = a, xt[me++] = e, Yi |= e, l.lanes |= e, l = l.alternate, l !== null && (l.lanes |= e);
  }
  function qi(l, t, a, e) {
    return fu(l, t, a, e), su(l);
  }
  function Ya(l, t) {
    return fu(l, null, null, t), su(l);
  }
  function Ms(l, t, a) {
    l.lanes |= a;
    var e = l.alternate;
    e !== null && (e.lanes |= a);
    for (var n = !1, u = l.return; u !== null; )
      u.childLanes |= a, e = u.alternate, e !== null && (e.childLanes |= a), u.tag === 22 && (l = u.stateNode, l === null || l._visibility & 1 || (n = !0)), l = u, u = u.return;
    return l.tag === 3 ? (u = l.stateNode, n && t !== null && (n = 31 - rt(a), l = u.hiddenUpdates, e = l[n], e === null ? l[n] = [t] : e.push(t), t.lane = a | 536870912), u) : null;
  }
  function su(l) {
    if (50 < Nn)
      throw Nn = 0, kc = null, Error(o(185));
    for (var t = l.return; t !== null; )
      l = t, t = l.return;
    return l.tag === 3 ? l.stateNode : null;
  }
  var he = {};
  function nm(l, t, a, e) {
    this.tag = l, this.key = a, this.sibling = this.child = this.return = this.stateNode = this.type = this.elementType = null, this.index = 0, this.refCleanup = this.ref = null, this.pendingProps = t, this.dependencies = this.memoizedState = this.updateQueue = this.memoizedProps = null, this.mode = e, this.subtreeFlags = this.flags = 0, this.deletions = null, this.childLanes = this.lanes = 0, this.alternate = null;
  }
  function ht(l, t, a, e) {
    return new nm(l, t, a, e);
  }
  function Gi(l) {
    return l = l.prototype, !(!l || !l.isReactComponent);
  }
  function Vt(l, t) {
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
  function ou(l, t, a, e, n, u) {
    var i = 0;
    if (e = l, typeof l == "function") Gi(l) && (i = 1);
    else if (typeof l == "string")
      i = sh(
        l,
        a,
        D.current
      ) ? 26 : l === "html" || l === "head" || l === "body" ? 27 : 5;
    else
      l: switch (l) {
        case at:
          return l = ht(31, a, t, n), l.elementType = at, l.lanes = u, l;
        case El:
          return qa(a.children, n, u, t);
        case Al:
          i = 8, n |= 24;
          break;
        case Yl:
          return l = ht(12, a, t, n | 2), l.elementType = Yl, l.lanes = u, l;
        case Il:
          return l = ht(13, a, t, n), l.elementType = Il, l.lanes = u, l;
        case fl:
          return l = ht(19, a, t, n), l.elementType = fl, l.lanes = u, l;
        default:
          if (typeof l == "object" && l !== null)
            switch (l.$$typeof) {
              case Ml:
                i = 10;
                break l;
              case Fl:
                i = 9;
                break l;
              case _l:
                i = 11;
                break l;
              case H:
                i = 14;
                break l;
              case xl:
                i = 16, e = null;
                break l;
            }
          i = 29, a = Error(
            o(130, l === null ? "null" : typeof l, "")
          ), e = null;
      }
    return t = ht(i, a, t, n), t.elementType = l, t.type = e, t.lanes = u, t;
  }
  function qa(l, t, a, e) {
    return l = ht(7, l, e, t), l.lanes = a, l;
  }
  function Xi(l, t, a) {
    return l = ht(6, l, null, t), l.lanes = a, l;
  }
  function Rs(l) {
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
  var Cs = /* @__PURE__ */ new WeakMap();
  function Tt(l, t) {
    if (typeof l == "object" && l !== null) {
      var a = Cs.get(l);
      return a !== void 0 ? a : (t = {
        value: l,
        source: t,
        stack: Qn(t)
      }, Cs.set(l, t), t);
    }
    return {
      value: l,
      source: t,
      stack: Qn(t)
    };
  }
  var ye = [], ve = 0, du = null, nn = 0, zt = [], Nt = 0, fa = null, Lt = 1, Bt = "";
  function Kt(l, t) {
    ye[ve++] = nn, ye[ve++] = du, du = l, nn = t;
  }
  function js(l, t, a) {
    zt[Nt++] = Lt, zt[Nt++] = Bt, zt[Nt++] = fa, fa = l;
    var e = Lt;
    l = Bt;
    var n = 32 - rt(e) - 1;
    e &= ~(1 << n), a += 1;
    var u = 32 - rt(t) + n;
    if (30 < u) {
      var i = n - n % 5;
      u = (e & (1 << i) - 1).toString(32), e >>= i, n -= i, Lt = 1 << 32 - rt(t) + n | a << n | e, Bt = u + l;
    } else
      Lt = 1 << u | a << n | e, Bt = l;
  }
  function Zi(l) {
    l.return !== null && (Kt(l, 1), js(l, 1, 0));
  }
  function Vi(l) {
    for (; l === du; )
      du = ye[--ve], ye[ve] = null, nn = ye[--ve], ye[ve] = null;
    for (; l === fa; )
      fa = zt[--Nt], zt[Nt] = null, Bt = zt[--Nt], zt[Nt] = null, Lt = zt[--Nt], zt[Nt] = null;
  }
  function Hs(l, t) {
    zt[Nt++] = Lt, zt[Nt++] = Bt, zt[Nt++] = fa, Lt = t.id, Bt = t.overflow, fa = l;
  }
  var Kl = null, gl = null, P = !1, sa = null, _t = !1, Ki = Error(o(519));
  function oa(l) {
    var t = Error(
      o(
        418,
        1 < arguments.length && arguments[1] !== void 0 && arguments[1] ? "text" : "HTML",
        ""
      )
    );
    throw un(Tt(t, l)), Ki;
  }
  function Ls(l) {
    var t = l.stateNode, a = l.type, e = l.memoizedProps;
    switch (t[Vl] = l, t[nt] = e, a) {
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
        for (a = 0; a < On.length; a++)
          $(On[a], t);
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
        $("invalid", t), Wf(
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
        $("invalid", t), Ff(t, e.value, e.defaultValue, e.children);
    }
    a = e.children, typeof a != "string" && typeof a != "number" && typeof a != "bigint" || t.textContent === "" + a || e.suppressHydrationWarning === !0 || lr(t.textContent, a) ? (e.popover != null && ($("beforetoggle", t), $("toggle", t)), e.onScroll != null && $("scroll", t), e.onScrollEnd != null && $("scrollend", t), e.onClick != null && (t.onclick = Qt), t = !0) : t = !1, t || oa(l, !0);
  }
  function Bs(l) {
    for (Kl = l.return; Kl; )
      switch (Kl.tag) {
        case 5:
        case 31:
        case 13:
          _t = !1;
          return;
        case 27:
        case 3:
          _t = !0;
          return;
        default:
          Kl = Kl.return;
      }
  }
  function pe(l) {
    if (l !== Kl) return !1;
    if (!P) return Bs(l), P = !0, !1;
    var t = l.tag, a;
    if ((a = t !== 3 && t !== 27) && ((a = t === 5) && (a = l.type, a = !(a !== "form" && a !== "button") || of(l.type, l.memoizedProps)), a = !a), a && gl && oa(l), Bs(l), t === 13) {
      if (l = l.memoizedState, l = l !== null ? l.dehydrated : null, !l) throw Error(o(317));
      gl = sr(l);
    } else if (t === 31) {
      if (l = l.memoizedState, l = l !== null ? l.dehydrated : null, !l) throw Error(o(317));
      gl = sr(l);
    } else
      t === 27 ? (t = gl, Ta(l.type) ? (l = yf, yf = null, gl = l) : gl = t) : gl = Kl ? Ut(l.stateNode.nextSibling) : null;
    return !0;
  }
  function Ga() {
    gl = Kl = null, P = !1;
  }
  function wi() {
    var l = sa;
    return l !== null && (st === null ? st = l : st.push.apply(
      st,
      l
    ), sa = null), l;
  }
  function un(l) {
    sa === null ? sa = [l] : sa.push(l);
  }
  var Ji = r(null), Xa = null, wt = null;
  function da(l, t, a) {
    O(Ji, t._currentValue), t._currentValue = a;
  }
  function Jt(l) {
    l._currentValue = Ji.current, N(Ji);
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
          mt(n.pendingProps.value, i.value) || (l !== null ? l.push(c) : l = [c]);
        }
      } else if (n === ll.current) {
        if (i = n.alternate, i === null) throw Error(o(387));
        i.memoizedState.memoizedState !== n.memoizedState.memoizedState && (l !== null ? l.push(Cn) : l = [Cn]);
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
      if (!mt(
        l.context._currentValue,
        l.memoizedValue
      ))
        return !0;
      l = l.next;
    }
    return !1;
  }
  function Qa(l) {
    Xa = l, wt = null, l = l.dependencies, l !== null && (l.firstContext = null);
  }
  function wl(l) {
    return Ys(Xa, l);
  }
  function mu(l, t) {
    return Xa === null && Qa(l), Ys(l, t);
  }
  function Ys(l, t) {
    var a = t._currentValue;
    if (t = { context: t, memoizedValue: a, next: null }, wt === null) {
      if (l === null) throw Error(o(308));
      wt = t, l.dependencies = { lanes: 0, firstContext: t }, l.flags |= 524288;
    } else wt = wt.next = t;
    return a;
  }
  var um = typeof AbortController < "u" ? AbortController : function() {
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
  }, im = f.unstable_scheduleCallback, cm = f.unstable_NormalPriority, Rl = {
    $$typeof: Ml,
    Consumer: null,
    Provider: null,
    _currentValue: null,
    _currentValue2: null,
    _threadCount: 0
  };
  function $i() {
    return {
      controller: new um(),
      data: /* @__PURE__ */ new Map(),
      refCount: 0
    };
  }
  function cn(l) {
    l.refCount--, l.refCount === 0 && im(cm, function() {
      l.controller.abort();
    });
  }
  var fn = null, Fi = 0, be = 0, Se = null;
  function fm(l, t) {
    if (fn === null) {
      var a = fn = [];
      Fi = 0, be = lf(), Se = {
        status: "pending",
        value: void 0,
        then: function(e) {
          a.push(e);
        }
      };
    }
    return Fi++, t.then(qs, qs), t;
  }
  function qs() {
    if (--Fi === 0 && fn !== null) {
      Se !== null && (Se.status = "fulfilled");
      var l = fn;
      fn = null, be = 0, Se = null;
      for (var t = 0; t < l.length; t++) (0, l[t])();
    }
  }
  function sm(l, t) {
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
  var Gs = b.S;
  b.S = function(l, t) {
    Td = Pl(), typeof t == "object" && t !== null && typeof t.then == "function" && fm(l, t), Gs !== null && Gs(l, t);
  };
  var Za = r(null);
  function Ii() {
    var l = Za.current;
    return l !== null ? l : pl.pooledCache;
  }
  function hu(l, t) {
    t === null ? O(Za, Za.current) : O(Za, t.pool);
  }
  function Xs() {
    var l = Ii();
    return l === null ? null : { parent: Rl._currentValue, pool: l };
  }
  var Ee = Error(o(460)), Pi = Error(o(474)), yu = Error(o(542)), vu = { then: function() {
  } };
  function Qs(l) {
    return l = l.status, l === "fulfilled" || l === "rejected";
  }
  function Zs(l, t, a) {
    switch (a = l[a], a === void 0 ? l.push(t) : a !== t && (t.then(Qt, Qt), t = a), t.status) {
      case "fulfilled":
        return t.value;
      case "rejected":
        throw l = t.reason, Ks(l), l;
      default:
        if (typeof t.status == "string") t.then(Qt, Qt);
        else {
          if (l = pl, l !== null && 100 < l.shellSuspendCounter)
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
            throw l = t.reason, Ks(l), l;
        }
        throw Ka = t, Ee;
    }
  }
  function Va(l) {
    try {
      var t = l._init;
      return t(l._payload);
    } catch (a) {
      throw a !== null && typeof a == "object" && typeof a.then == "function" ? (Ka = a, Ee) : a;
    }
  }
  var Ka = null;
  function Vs() {
    if (Ka === null) throw Error(o(459));
    var l = Ka;
    return Ka = null, l;
  }
  function Ks(l) {
    if (l === Ee || l === yu)
      throw Error(o(483));
  }
  var Ae = null, sn = 0;
  function pu(l) {
    var t = sn;
    return sn += 1, Ae === null && (Ae = []), Zs(Ae, l, t);
  }
  function on(l, t) {
    t = t.props.ref, l.ref = t !== void 0 ? t : null;
  }
  function gu(l, t) {
    throw t.$$typeof === ml ? Error(o(525)) : (l = Object.prototype.toString.call(t), Error(
      o(
        31,
        l === "[object Object]" ? "object with keys {" + Object.keys(t).join(", ") + "}" : l
      )
    ));
  }
  function ws(l) {
    function t(h, d) {
      if (l) {
        var y = h.deletions;
        y === null ? (h.deletions = [d], h.flags |= 16) : y.push(d);
      }
    }
    function a(h, d) {
      if (!l) return null;
      for (; d !== null; )
        t(h, d), d = d.sibling;
      return null;
    }
    function e(h) {
      for (var d = /* @__PURE__ */ new Map(); h !== null; )
        h.key !== null ? d.set(h.key, h) : d.set(h.index, h), h = h.sibling;
      return d;
    }
    function n(h, d) {
      return h = Vt(h, d), h.index = 0, h.sibling = null, h;
    }
    function u(h, d, y) {
      return h.index = y, l ? (y = h.alternate, y !== null ? (y = y.index, y < d ? (h.flags |= 67108866, d) : y) : (h.flags |= 67108866, d)) : (h.flags |= 1048576, d);
    }
    function i(h) {
      return l && h.alternate === null && (h.flags |= 67108866), h;
    }
    function c(h, d, y, x) {
      return d === null || d.tag !== 6 ? (d = Xi(y, h.mode, x), d.return = h, d) : (d = n(d, y), d.return = h, d);
    }
    function s(h, d, y, x) {
      var L = y.type;
      return L === El ? A(
        h,
        d,
        y.props.children,
        x,
        y.key
      ) : d !== null && (d.elementType === L || typeof L == "object" && L !== null && L.$$typeof === xl && Va(L) === d.type) ? (d = n(d, y.props), on(d, y), d.return = h, d) : (d = ou(
        y.type,
        y.key,
        y.props,
        null,
        h.mode,
        x
      ), on(d, y), d.return = h, d);
    }
    function v(h, d, y, x) {
      return d === null || d.tag !== 4 || d.stateNode.containerInfo !== y.containerInfo || d.stateNode.implementation !== y.implementation ? (d = Qi(y, h.mode, x), d.return = h, d) : (d = n(d, y.children || []), d.return = h, d);
    }
    function A(h, d, y, x, L) {
      return d === null || d.tag !== 7 ? (d = qa(
        y,
        h.mode,
        x,
        L
      ), d.return = h, d) : (d = n(d, y), d.return = h, d);
    }
    function z(h, d, y) {
      if (typeof d == "string" && d !== "" || typeof d == "number" || typeof d == "bigint")
        return d = Xi(
          "" + d,
          h.mode,
          y
        ), d.return = h, d;
      if (typeof d == "object" && d !== null) {
        switch (d.$$typeof) {
          case Xl:
            return y = ou(
              d.type,
              d.key,
              d.props,
              null,
              h.mode,
              y
            ), on(y, d), y.return = h, y;
          case Ll:
            return d = Qi(
              d,
              h.mode,
              y
            ), d.return = h, d;
          case xl:
            return d = Va(d), z(h, d, y);
        }
        if (w(d) || Tl(d))
          return d = qa(
            d,
            h.mode,
            y,
            null
          ), d.return = h, d;
        if (typeof d.then == "function")
          return z(h, pu(d), y);
        if (d.$$typeof === Ml)
          return z(
            h,
            mu(h, d),
            y
          );
        gu(h, d);
      }
      return null;
    }
    function p(h, d, y, x) {
      var L = d !== null ? d.key : null;
      if (typeof y == "string" && y !== "" || typeof y == "number" || typeof y == "bigint")
        return L !== null ? null : c(h, d, "" + y, x);
      if (typeof y == "object" && y !== null) {
        switch (y.$$typeof) {
          case Xl:
            return y.key === L ? s(h, d, y, x) : null;
          case Ll:
            return y.key === L ? v(h, d, y, x) : null;
          case xl:
            return y = Va(y), p(h, d, y, x);
        }
        if (w(y) || Tl(y))
          return L !== null ? null : A(h, d, y, x, null);
        if (typeof y.then == "function")
          return p(
            h,
            d,
            pu(y),
            x
          );
        if (y.$$typeof === Ml)
          return p(
            h,
            d,
            mu(h, y),
            x
          );
        gu(h, y);
      }
      return null;
    }
    function S(h, d, y, x, L) {
      if (typeof x == "string" && x !== "" || typeof x == "number" || typeof x == "bigint")
        return h = h.get(y) || null, c(d, h, "" + x, L);
      if (typeof x == "object" && x !== null) {
        switch (x.$$typeof) {
          case Xl:
            return h = h.get(
              x.key === null ? y : x.key
            ) || null, s(d, h, x, L);
          case Ll:
            return h = h.get(
              x.key === null ? y : x.key
            ) || null, v(d, h, x, L);
          case xl:
            return x = Va(x), S(
              h,
              d,
              y,
              x,
              L
            );
        }
        if (w(x) || Tl(x))
          return h = h.get(y) || null, A(d, h, x, L, null);
        if (typeof x.then == "function")
          return S(
            h,
            d,
            y,
            pu(x),
            L
          );
        if (x.$$typeof === Ml)
          return S(
            h,
            d,
            y,
            mu(d, x),
            L
          );
        gu(d, x);
      }
      return null;
    }
    function M(h, d, y, x) {
      for (var L = null, el = null, C = d, J = d = 0, I = null; C !== null && J < y.length; J++) {
        C.index > J ? (I = C, C = null) : I = C.sibling;
        var nl = p(
          h,
          C,
          y[J],
          x
        );
        if (nl === null) {
          C === null && (C = I);
          break;
        }
        l && C && nl.alternate === null && t(h, C), d = u(nl, d, J), el === null ? L = nl : el.sibling = nl, el = nl, C = I;
      }
      if (J === y.length)
        return a(h, C), P && Kt(h, J), L;
      if (C === null) {
        for (; J < y.length; J++)
          C = z(h, y[J], x), C !== null && (d = u(
            C,
            d,
            J
          ), el === null ? L = C : el.sibling = C, el = C);
        return P && Kt(h, J), L;
      }
      for (C = e(C); J < y.length; J++)
        I = S(
          C,
          h,
          J,
          y[J],
          x
        ), I !== null && (l && I.alternate !== null && C.delete(
          I.key === null ? J : I.key
        ), d = u(
          I,
          d,
          J
        ), el === null ? L = I : el.sibling = I, el = I);
      return l && C.forEach(function(Ua) {
        return t(h, Ua);
      }), P && Kt(h, J), L;
    }
    function q(h, d, y, x) {
      if (y == null) throw Error(o(151));
      for (var L = null, el = null, C = d, J = d = 0, I = null, nl = y.next(); C !== null && !nl.done; J++, nl = y.next()) {
        C.index > J ? (I = C, C = null) : I = C.sibling;
        var Ua = p(h, C, nl.value, x);
        if (Ua === null) {
          C === null && (C = I);
          break;
        }
        l && C && Ua.alternate === null && t(h, C), d = u(Ua, d, J), el === null ? L = Ua : el.sibling = Ua, el = Ua, C = I;
      }
      if (nl.done)
        return a(h, C), P && Kt(h, J), L;
      if (C === null) {
        for (; !nl.done; J++, nl = y.next())
          nl = z(h, nl.value, x), nl !== null && (d = u(nl, d, J), el === null ? L = nl : el.sibling = nl, el = nl);
        return P && Kt(h, J), L;
      }
      for (C = e(C); !nl.done; J++, nl = y.next())
        nl = S(C, h, J, nl.value, x), nl !== null && (l && nl.alternate !== null && C.delete(nl.key === null ? J : nl.key), d = u(nl, d, J), el === null ? L = nl : el.sibling = nl, el = nl);
      return l && C.forEach(function(Sh) {
        return t(h, Sh);
      }), P && Kt(h, J), L;
    }
    function vl(h, d, y, x) {
      if (typeof y == "object" && y !== null && y.type === El && y.key === null && (y = y.props.children), typeof y == "object" && y !== null) {
        switch (y.$$typeof) {
          case Xl:
            l: {
              for (var L = y.key; d !== null; ) {
                if (d.key === L) {
                  if (L = y.type, L === El) {
                    if (d.tag === 7) {
                      a(
                        h,
                        d.sibling
                      ), x = n(
                        d,
                        y.props.children
                      ), x.return = h, h = x;
                      break l;
                    }
                  } else if (d.elementType === L || typeof L == "object" && L !== null && L.$$typeof === xl && Va(L) === d.type) {
                    a(
                      h,
                      d.sibling
                    ), x = n(d, y.props), on(x, y), x.return = h, h = x;
                    break l;
                  }
                  a(h, d);
                  break;
                } else t(h, d);
                d = d.sibling;
              }
              y.type === El ? (x = qa(
                y.props.children,
                h.mode,
                x,
                y.key
              ), x.return = h, h = x) : (x = ou(
                y.type,
                y.key,
                y.props,
                null,
                h.mode,
                x
              ), on(x, y), x.return = h, h = x);
            }
            return i(h);
          case Ll:
            l: {
              for (L = y.key; d !== null; ) {
                if (d.key === L)
                  if (d.tag === 4 && d.stateNode.containerInfo === y.containerInfo && d.stateNode.implementation === y.implementation) {
                    a(
                      h,
                      d.sibling
                    ), x = n(d, y.children || []), x.return = h, h = x;
                    break l;
                  } else {
                    a(h, d);
                    break;
                  }
                else t(h, d);
                d = d.sibling;
              }
              x = Qi(y, h.mode, x), x.return = h, h = x;
            }
            return i(h);
          case xl:
            return y = Va(y), vl(
              h,
              d,
              y,
              x
            );
        }
        if (w(y))
          return M(
            h,
            d,
            y,
            x
          );
        if (Tl(y)) {
          if (L = Tl(y), typeof L != "function") throw Error(o(150));
          return y = L.call(y), q(
            h,
            d,
            y,
            x
          );
        }
        if (typeof y.then == "function")
          return vl(
            h,
            d,
            pu(y),
            x
          );
        if (y.$$typeof === Ml)
          return vl(
            h,
            d,
            mu(h, y),
            x
          );
        gu(h, y);
      }
      return typeof y == "string" && y !== "" || typeof y == "number" || typeof y == "bigint" ? (y = "" + y, d !== null && d.tag === 6 ? (a(h, d.sibling), x = n(d, y), x.return = h, h = x) : (a(h, d), x = Xi(y, h.mode, x), x.return = h, h = x), i(h)) : a(h, d);
    }
    return function(h, d, y, x) {
      try {
        sn = 0;
        var L = vl(
          h,
          d,
          y,
          x
        );
        return Ae = null, L;
      } catch (C) {
        if (C === Ee || C === yu) throw C;
        var el = ht(29, C, null, h.mode);
        return el.lanes = x, el.return = h, el;
      }
    };
  }
  var wa = ws(!0), Js = ws(!1), ra = !1;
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
  function ha(l, t, a) {
    var e = l.updateQueue;
    if (e === null) return null;
    if (e = e.shared, (il & 2) !== 0) {
      var n = e.pending;
      return n === null ? t.next = t : (t.next = n.next, n.next = t), e.pending = t, t = su(l), Ms(l, null, a), t;
    }
    return fu(l, e, t, a), su(l);
  }
  function dn(l, t, a) {
    if (t = t.updateQueue, t !== null && (t = t.shared, (a & 4194048) !== 0)) {
      var e = t.lanes;
      e &= l.pendingLanes, a |= e, t.lanes = a, Yf(l, a);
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
  function rn() {
    if (ec) {
      var l = Se;
      if (l !== null) throw l;
    }
  }
  function mn(l, t, a, e) {
    ec = !1;
    var n = l.updateQueue;
    ra = !1;
    var u = n.firstBaseUpdate, i = n.lastBaseUpdate, c = n.shared.pending;
    if (c !== null) {
      n.shared.pending = null;
      var s = c, v = s.next;
      s.next = null, i === null ? u = v : i.next = v, i = s;
      var A = l.alternate;
      A !== null && (A = A.updateQueue, c = A.lastBaseUpdate, c !== i && (c === null ? A.firstBaseUpdate = v : c.next = v, A.lastBaseUpdate = s));
    }
    if (u !== null) {
      var z = n.baseState;
      i = 0, A = v = s = null, c = u;
      do {
        var p = c.lane & -536870913, S = p !== c.lane;
        if (S ? (F & p) === p : (e & p) === p) {
          p !== 0 && p === be && (ec = !0), A !== null && (A = A.next = {
            lane: 0,
            tag: c.tag,
            payload: c.payload,
            callback: null,
            next: null
          });
          l: {
            var M = l, q = c;
            p = t;
            var vl = a;
            switch (q.tag) {
              case 1:
                if (M = q.payload, typeof M == "function") {
                  z = M.call(vl, z, p);
                  break l;
                }
                z = M;
                break l;
              case 3:
                M.flags = M.flags & -65537 | 128;
              case 0:
                if (M = q.payload, p = typeof M == "function" ? M.call(vl, z, p) : M, p == null) break l;
                z = j({}, z, p);
                break l;
              case 2:
                ra = !0;
            }
          }
          p = c.callback, p !== null && (l.flags |= 64, S && (l.flags |= 8192), S = n.callbacks, S === null ? n.callbacks = [p] : S.push(p));
        } else
          S = {
            lane: p,
            tag: c.tag,
            payload: c.payload,
            callback: c.callback,
            next: null
          }, A === null ? (v = A = S, s = z) : A = A.next = S, i |= p;
        if (c = c.next, c === null) {
          if (c = n.shared.pending, c === null)
            break;
          S = c, c = S.next, S.next = null, n.lastBaseUpdate = S, n.shared.pending = null;
        }
      } while (!0);
      A === null && (s = z), n.baseState = s, n.firstBaseUpdate = v, n.lastBaseUpdate = A, u === null && (n.shared.lanes = 0), ba |= i, l.lanes = i, l.memoizedState = z;
    }
  }
  function ks(l, t) {
    if (typeof l != "function")
      throw Error(o(191, l));
    l.call(t);
  }
  function Ws(l, t) {
    var a = l.callbacks;
    if (a !== null)
      for (l.callbacks = null, l = 0; l < a.length; l++)
        ks(a[l], t);
  }
  var xe = r(null), bu = r(0);
  function $s(l, t) {
    l = aa, O(bu, l), O(xe, t), aa = l | t.baseLanes;
  }
  function nc() {
    O(bu, aa), O(xe, xe.current);
  }
  function uc() {
    aa = bu.current, N(xe), N(bu);
  }
  var yt = r(null), Ot = null;
  function ya(l) {
    var t = l.alternate;
    O(Ol, Ol.current & 1), O(yt, l), Ot === null && (t === null || xe.current !== null || t.memoizedState !== null) && (Ot = l);
  }
  function ic(l) {
    O(Ol, Ol.current), O(yt, l), Ot === null && (Ot = l);
  }
  function Fs(l) {
    l.tag === 22 ? (O(Ol, Ol.current), O(yt, l), Ot === null && (Ot = l)) : va();
  }
  function va() {
    O(Ol, Ol.current), O(yt, yt.current);
  }
  function vt(l) {
    N(yt), Ot === l && (Ot = null), N(Ol);
  }
  var Ol = r(0);
  function Su(l) {
    for (var t = l; t !== null; ) {
      if (t.tag === 13) {
        var a = t.memoizedState;
        if (a !== null && (a = a.dehydrated, a === null || mf(a) || hf(a)))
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
  var kt = 0, K = null, hl = null, Cl = null, Eu = !1, Te = !1, Ja = !1, Au = 0, hn = 0, ze = null, om = 0;
  function zl() {
    throw Error(o(321));
  }
  function cc(l, t) {
    if (t === null) return !1;
    for (var a = 0; a < t.length && a < l.length; a++)
      if (!mt(l[a], t[a])) return !1;
    return !0;
  }
  function fc(l, t, a, e, n, u) {
    return kt = u, K = t, t.memoizedState = null, t.updateQueue = null, t.lanes = 0, b.H = l === null || l.memoizedState === null ? Ho : xc, Ja = !1, u = a(e, n), Ja = !1, Te && (u = Ps(
      t,
      a,
      e,
      n
    )), Is(l), u;
  }
  function Is(l) {
    b.H = pn;
    var t = hl !== null && hl.next !== null;
    if (kt = 0, Cl = hl = K = null, Eu = !1, hn = 0, ze = null, t) throw Error(o(300));
    l === null || jl || (l = l.dependencies, l !== null && ru(l) && (jl = !0));
  }
  function Ps(l, t, a, e) {
    K = l;
    var n = 0;
    do {
      if (Te && (ze = null), hn = 0, Te = !1, 25 <= n) throw Error(o(301));
      if (n += 1, Cl = hl = null, l.updateQueue != null) {
        var u = l.updateQueue;
        u.lastEffect = null, u.events = null, u.stores = null, u.memoCache != null && (u.memoCache.index = 0);
      }
      b.H = Lo, u = t(a, e);
    } while (Te);
    return u;
  }
  function dm() {
    var l = b.H, t = l.useState()[0];
    return t = typeof t.then == "function" ? yn(t) : t, l = l.useState()[0], (hl !== null ? hl.memoizedState : null) !== l && (K.flags |= 1024), t;
  }
  function sc() {
    var l = Au !== 0;
    return Au = 0, l;
  }
  function oc(l, t, a) {
    t.updateQueue = l.updateQueue, t.flags &= -2053, l.lanes &= ~a;
  }
  function dc(l) {
    if (Eu) {
      for (l = l.memoizedState; l !== null; ) {
        var t = l.queue;
        t !== null && (t.pending = null), l = l.next;
      }
      Eu = !1;
    }
    kt = 0, Cl = hl = K = null, Te = !1, hn = Au = 0, ze = null;
  }
  function lt() {
    var l = {
      memoizedState: null,
      baseState: null,
      baseQueue: null,
      queue: null,
      next: null
    };
    return Cl === null ? K.memoizedState = Cl = l : Cl = Cl.next = l, Cl;
  }
  function Ul() {
    if (hl === null) {
      var l = K.alternate;
      l = l !== null ? l.memoizedState : null;
    } else l = hl.next;
    var t = Cl === null ? K.memoizedState : Cl.next;
    if (t !== null)
      Cl = t, hl = l;
    else {
      if (l === null)
        throw K.alternate === null ? Error(o(467)) : Error(o(310));
      hl = l, l = {
        memoizedState: hl.memoizedState,
        baseState: hl.baseState,
        baseQueue: hl.baseQueue,
        queue: hl.queue,
        next: null
      }, Cl === null ? K.memoizedState = Cl = l : Cl = Cl.next = l;
    }
    return Cl;
  }
  function xu() {
    return { lastEffect: null, events: null, stores: null, memoCache: null };
  }
  function yn(l) {
    var t = hn;
    return hn += 1, ze === null && (ze = []), l = Zs(ze, l, t), t = K, (Cl === null ? t.memoizedState : Cl.next) === null && (t = t.alternate, b.H = t === null || t.memoizedState === null ? Ho : xc), l;
  }
  function Tu(l) {
    if (l !== null && typeof l == "object") {
      if (typeof l.then == "function") return yn(l);
      if (l.$$typeof === Ml) return wl(l);
    }
    throw Error(o(438, String(l)));
  }
  function rc(l) {
    var t = null, a = K.updateQueue;
    if (a !== null && (t = a.memoCache), t == null) {
      var e = K.alternate;
      e !== null && (e = e.updateQueue, e !== null && (e = e.memoCache, e != null && (t = {
        data: e.data.map(function(n) {
          return n.slice();
        }),
        index: 0
      })));
    }
    if (t == null && (t = { data: [], index: 0 }), a === null && (a = xu(), K.updateQueue = a), a.memoCache = t, a = t.data[t.index], a === void 0)
      for (a = t.data[t.index] = Array(l), e = 0; e < l; e++)
        a[e] = Dt;
    return t.index++, a;
  }
  function Wt(l, t) {
    return typeof t == "function" ? t(l) : t;
  }
  function zu(l) {
    var t = Ul();
    return mc(t, hl, l);
  }
  function mc(l, t, a) {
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
      var c = i = null, s = null, v = t, A = !1;
      do {
        var z = v.lane & -536870913;
        if (z !== v.lane ? (F & z) === z : (kt & z) === z) {
          var p = v.revertLane;
          if (p === 0)
            s !== null && (s = s.next = {
              lane: 0,
              revertLane: 0,
              gesture: null,
              action: v.action,
              hasEagerState: v.hasEagerState,
              eagerState: v.eagerState,
              next: null
            }), z === be && (A = !0);
          else if ((kt & p) === p) {
            v = v.next, p === be && (A = !0);
            continue;
          } else
            z = {
              lane: 0,
              revertLane: v.revertLane,
              gesture: null,
              action: v.action,
              hasEagerState: v.hasEagerState,
              eagerState: v.eagerState,
              next: null
            }, s === null ? (c = s = z, i = u) : s = s.next = z, K.lanes |= p, ba |= p;
          z = v.action, Ja && a(u, z), u = v.hasEagerState ? v.eagerState : a(u, z);
        } else
          p = {
            lane: z,
            revertLane: v.revertLane,
            gesture: v.gesture,
            action: v.action,
            hasEagerState: v.hasEagerState,
            eagerState: v.eagerState,
            next: null
          }, s === null ? (c = s = p, i = u) : s = s.next = p, K.lanes |= z, ba |= z;
        v = v.next;
      } while (v !== null && v !== t);
      if (s === null ? i = u : s.next = c, !mt(u, l.memoizedState) && (jl = !0, A && (a = Se, a !== null)))
        throw a;
      l.memoizedState = u, l.baseState = i, l.baseQueue = s, e.lastRenderedState = u;
    }
    return n === null && (e.lanes = 0), [l.memoizedState, e.dispatch];
  }
  function hc(l) {
    var t = Ul(), a = t.queue;
    if (a === null) throw Error(o(311));
    a.lastRenderedReducer = l;
    var e = a.dispatch, n = a.pending, u = t.memoizedState;
    if (n !== null) {
      a.pending = null;
      var i = n = n.next;
      do
        u = l(u, i.action), i = i.next;
      while (i !== n);
      mt(u, t.memoizedState) || (jl = !0), t.memoizedState = u, t.baseQueue === null && (t.baseState = u), a.lastRenderedState = u;
    }
    return [u, e];
  }
  function lo(l, t, a) {
    var e = K, n = Ul(), u = P;
    if (u) {
      if (a === void 0) throw Error(o(407));
      a = a();
    } else a = t();
    var i = !mt(
      (hl || n).memoizedState,
      a
    );
    if (i && (n.memoizedState = a, jl = !0), n = n.queue, pc(eo.bind(null, e, n, l), [
      l
    ]), n.getSnapshot !== t || i || Cl !== null && Cl.memoizedState.tag & 1) {
      if (e.flags |= 2048, Ne(
        9,
        { destroy: void 0 },
        ao.bind(
          null,
          e,
          n,
          a,
          t
        ),
        null
      ), pl === null) throw Error(o(349));
      u || (kt & 127) !== 0 || to(e, t, a);
    }
    return a;
  }
  function to(l, t, a) {
    l.flags |= 16384, l = { getSnapshot: t, value: a }, t = K.updateQueue, t === null ? (t = xu(), K.updateQueue = t, t.stores = [l]) : (a = t.stores, a === null ? t.stores = [l] : a.push(l));
  }
  function ao(l, t, a, e) {
    t.value = a, t.getSnapshot = e, no(t) && uo(l);
  }
  function eo(l, t, a) {
    return a(function() {
      no(t) && uo(l);
    });
  }
  function no(l) {
    var t = l.getSnapshot;
    l = l.value;
    try {
      var a = t();
      return !mt(l, a);
    } catch {
      return !0;
    }
  }
  function uo(l) {
    var t = Ya(l, 2);
    t !== null && ot(t, l, 2);
  }
  function yc(l) {
    var t = lt();
    if (typeof l == "function") {
      var a = l;
      if (l = a(), Ja) {
        ua(!0);
        try {
          a();
        } finally {
          ua(!1);
        }
      }
    }
    return t.memoizedState = t.baseState = l, t.queue = {
      pending: null,
      lanes: 0,
      dispatch: null,
      lastRenderedReducer: Wt,
      lastRenderedState: l
    }, t;
  }
  function io(l, t, a, e) {
    return l.baseState = a, mc(
      l,
      hl,
      typeof e == "function" ? e : Wt
    );
  }
  function rm(l, t, a, e, n) {
    if (Ou(l)) throw Error(o(485));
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
      b.T !== null ? a(!0) : u.isTransition = !1, e(u), a = t.pending, a === null ? (u.next = t.pending = u, co(t, u)) : (u.next = a.next, t.pending = a.next = u);
    }
  }
  function co(l, t) {
    var a = t.action, e = t.payload, n = l.state;
    if (t.isTransition) {
      var u = b.T, i = {};
      b.T = i;
      try {
        var c = a(n, e), s = b.S;
        s !== null && s(i, c), fo(l, t, c);
      } catch (v) {
        vc(l, t, v);
      } finally {
        u !== null && i.types !== null && (u.types = i.types), b.T = u;
      }
    } else
      try {
        u = a(n, e), fo(l, t, u);
      } catch (v) {
        vc(l, t, v);
      }
  }
  function fo(l, t, a) {
    a !== null && typeof a == "object" && typeof a.then == "function" ? a.then(
      function(e) {
        so(l, t, e);
      },
      function(e) {
        return vc(l, t, e);
      }
    ) : so(l, t, a);
  }
  function so(l, t, a) {
    t.status = "fulfilled", t.value = a, oo(t), l.state = a, t = l.pending, t !== null && (a = t.next, a === t ? l.pending = null : (a = a.next, t.next = a, co(l, a)));
  }
  function vc(l, t, a) {
    var e = l.pending;
    if (l.pending = null, e !== null) {
      e = e.next;
      do
        t.status = "rejected", t.reason = a, oo(t), t = t.next;
      while (t !== e);
    }
    l.action = null;
  }
  function oo(l) {
    l = l.listeners;
    for (var t = 0; t < l.length; t++) (0, l[t])();
  }
  function ro(l, t) {
    return t;
  }
  function mo(l, t) {
    if (P) {
      var a = pl.formState;
      if (a !== null) {
        l: {
          var e = K;
          if (P) {
            if (gl) {
              t: {
                for (var n = gl, u = _t; n.nodeType !== 8; ) {
                  if (!u) {
                    n = null;
                    break t;
                  }
                  if (n = Ut(
                    n.nextSibling
                  ), n === null) {
                    n = null;
                    break t;
                  }
                }
                u = n.data, n = u === "F!" || u === "F" ? n : null;
              }
              if (n) {
                gl = Ut(
                  n.nextSibling
                ), e = n.data === "F!";
                break l;
              }
            }
            oa(e);
          }
          e = !1;
        }
        e && (t = a[0]);
      }
    }
    return a = lt(), a.memoizedState = a.baseState = t, e = {
      pending: null,
      lanes: 0,
      dispatch: null,
      lastRenderedReducer: ro,
      lastRenderedState: t
    }, a.queue = e, a = Ro.bind(
      null,
      K,
      e
    ), e.dispatch = a, e = yc(!1), u = Ac.bind(
      null,
      K,
      !1,
      e.queue
    ), e = lt(), n = {
      state: t,
      dispatch: null,
      action: l,
      pending: null
    }, e.queue = n, a = rm.bind(
      null,
      K,
      n,
      u,
      a
    ), n.dispatch = a, e.memoizedState = l, [t, a, !1];
  }
  function ho(l) {
    var t = Ul();
    return yo(t, hl, l);
  }
  function yo(l, t, a) {
    if (t = mc(
      l,
      t,
      ro
    )[0], l = zu(Wt)[0], typeof t == "object" && t !== null && typeof t.then == "function")
      try {
        var e = yn(t);
      } catch (i) {
        throw i === Ee ? yu : i;
      }
    else e = t;
    t = Ul();
    var n = t.queue, u = n.dispatch;
    return a !== t.memoizedState && (K.flags |= 2048, Ne(
      9,
      { destroy: void 0 },
      mm.bind(null, n, a),
      null
    )), [e, u, l];
  }
  function mm(l, t) {
    l.action = t;
  }
  function vo(l) {
    var t = Ul(), a = hl;
    if (a !== null)
      return yo(t, a, l);
    Ul(), t = t.memoizedState, a = Ul();
    var e = a.queue.dispatch;
    return a.memoizedState = l, [t, e, !1];
  }
  function Ne(l, t, a, e) {
    return l = { tag: l, create: a, deps: e, inst: t, next: null }, t = K.updateQueue, t === null && (t = xu(), K.updateQueue = t), a = t.lastEffect, a === null ? t.lastEffect = l.next = l : (e = a.next, a.next = l, l.next = e, t.lastEffect = l), l;
  }
  function po() {
    return Ul().memoizedState;
  }
  function Nu(l, t, a, e) {
    var n = lt();
    K.flags |= l, n.memoizedState = Ne(
      1 | t,
      { destroy: void 0 },
      a,
      e === void 0 ? null : e
    );
  }
  function _u(l, t, a, e) {
    var n = Ul();
    e = e === void 0 ? null : e;
    var u = n.memoizedState.inst;
    hl !== null && e !== null && cc(e, hl.memoizedState.deps) ? n.memoizedState = Ne(t, u, a, e) : (K.flags |= l, n.memoizedState = Ne(
      1 | t,
      u,
      a,
      e
    ));
  }
  function go(l, t) {
    Nu(8390656, 8, l, t);
  }
  function pc(l, t) {
    _u(2048, 8, l, t);
  }
  function hm(l) {
    K.flags |= 4;
    var t = K.updateQueue;
    if (t === null)
      t = xu(), K.updateQueue = t, t.events = [l];
    else {
      var a = t.events;
      a === null ? t.events = [l] : a.push(l);
    }
  }
  function bo(l) {
    var t = Ul().memoizedState;
    return hm({ ref: t, nextImpl: l }), function() {
      if ((il & 2) !== 0) throw Error(o(440));
      return t.impl.apply(void 0, arguments);
    };
  }
  function So(l, t) {
    return _u(4, 2, l, t);
  }
  function Eo(l, t) {
    return _u(4, 4, l, t);
  }
  function Ao(l, t) {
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
    a = a != null ? a.concat([l]) : null, _u(4, 4, Ao.bind(null, t, l), a);
  }
  function gc() {
  }
  function To(l, t) {
    var a = Ul();
    t = t === void 0 ? null : t;
    var e = a.memoizedState;
    return t !== null && cc(t, e[1]) ? e[0] : (a.memoizedState = [l, t], l);
  }
  function zo(l, t) {
    var a = Ul();
    t = t === void 0 ? null : t;
    var e = a.memoizedState;
    if (t !== null && cc(t, e[1]))
      return e[0];
    if (e = l(), Ja) {
      ua(!0);
      try {
        l();
      } finally {
        ua(!1);
      }
    }
    return a.memoizedState = [e, t], e;
  }
  function bc(l, t, a) {
    return a === void 0 || (kt & 1073741824) !== 0 && (F & 261930) === 0 ? l.memoizedState = t : (l.memoizedState = a, l = Nd(), K.lanes |= l, ba |= l, a);
  }
  function No(l, t, a, e) {
    return mt(a, t) ? a : xe.current !== null ? (l = bc(l, a, e), mt(l, t) || (jl = !0), l) : (kt & 42) === 0 || (kt & 1073741824) !== 0 && (F & 261930) === 0 ? (jl = !0, l.memoizedState = a) : (l = Nd(), K.lanes |= l, ba |= l, t);
  }
  function _o(l, t, a, e, n) {
    var u = _.p;
    _.p = u !== 0 && 8 > u ? u : 8;
    var i = b.T, c = {};
    b.T = c, Ac(l, !1, t, a);
    try {
      var s = n(), v = b.S;
      if (v !== null && v(c, s), s !== null && typeof s == "object" && typeof s.then == "function") {
        var A = sm(
          s,
          e
        );
        vn(
          l,
          t,
          A,
          bt(l)
        );
      } else
        vn(
          l,
          t,
          e,
          bt(l)
        );
    } catch (z) {
      vn(
        l,
        t,
        { then: function() {
        }, status: "rejected", reason: z },
        bt()
      );
    } finally {
      _.p = u, i !== null && c.types !== null && (i.types = c.types), b.T = i;
    }
  }
  function ym() {
  }
  function Sc(l, t, a, e) {
    if (l.tag !== 5) throw Error(o(476));
    var n = Oo(l).queue;
    _o(
      l,
      n,
      t,
      Y,
      a === null ? ym : function() {
        return Uo(l), a(e);
      }
    );
  }
  function Oo(l) {
    var t = l.memoizedState;
    if (t !== null) return t;
    t = {
      memoizedState: Y,
      baseState: Y,
      baseQueue: null,
      queue: {
        pending: null,
        lanes: 0,
        dispatch: null,
        lastRenderedReducer: Wt,
        lastRenderedState: Y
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
        lastRenderedReducer: Wt,
        lastRenderedState: a
      },
      next: null
    }, l.memoizedState = t, l = l.alternate, l !== null && (l.memoizedState = t), t;
  }
  function Uo(l) {
    var t = Oo(l);
    t.next === null && (t = l.alternate.memoizedState), vn(
      l,
      t.next.queue,
      {},
      bt()
    );
  }
  function Ec() {
    return wl(Cn);
  }
  function Mo() {
    return Ul().memoizedState;
  }
  function Do() {
    return Ul().memoizedState;
  }
  function vm(l) {
    for (var t = l.return; t !== null; ) {
      switch (t.tag) {
        case 24:
        case 3:
          var a = bt();
          l = ma(a);
          var e = ha(t, l, a);
          e !== null && (ot(e, t, a), dn(e, t, a)), t = { cache: $i() }, l.payload = t;
          return;
      }
      t = t.return;
    }
  }
  function pm(l, t, a) {
    var e = bt();
    a = {
      lane: e,
      revertLane: 0,
      gesture: null,
      action: a,
      hasEagerState: !1,
      eagerState: null,
      next: null
    }, Ou(l) ? Co(t, a) : (a = qi(l, t, a, e), a !== null && (ot(a, l, e), jo(a, t, e)));
  }
  function Ro(l, t, a) {
    var e = bt();
    vn(l, t, a, e);
  }
  function vn(l, t, a, e) {
    var n = {
      lane: e,
      revertLane: 0,
      gesture: null,
      action: a,
      hasEagerState: !1,
      eagerState: null,
      next: null
    };
    if (Ou(l)) Co(t, n);
    else {
      var u = l.alternate;
      if (l.lanes === 0 && (u === null || u.lanes === 0) && (u = t.lastRenderedReducer, u !== null))
        try {
          var i = t.lastRenderedState, c = u(i, a);
          if (n.hasEagerState = !0, n.eagerState = c, mt(c, i))
            return fu(l, t, n, 0), pl === null && cu(), !1;
        } catch {
        }
      if (a = qi(l, t, n, e), a !== null)
        return ot(a, l, e), jo(a, t, e), !0;
    }
    return !1;
  }
  function Ac(l, t, a, e) {
    if (e = {
      lane: 2,
      revertLane: lf(),
      gesture: null,
      action: e,
      hasEagerState: !1,
      eagerState: null,
      next: null
    }, Ou(l)) {
      if (t) throw Error(o(479));
    } else
      t = qi(
        l,
        a,
        e,
        2
      ), t !== null && ot(t, l, 2);
  }
  function Ou(l) {
    var t = l.alternate;
    return l === K || t !== null && t === K;
  }
  function Co(l, t) {
    Te = Eu = !0;
    var a = l.pending;
    a === null ? t.next = t : (t.next = a.next, a.next = t), l.pending = t;
  }
  function jo(l, t, a) {
    if ((a & 4194048) !== 0) {
      var e = t.lanes;
      e &= l.pendingLanes, a |= e, t.lanes = a, Yf(l, a);
    }
  }
  var pn = {
    readContext: wl,
    use: Tu,
    useCallback: zl,
    useContext: zl,
    useEffect: zl,
    useImperativeHandle: zl,
    useLayoutEffect: zl,
    useInsertionEffect: zl,
    useMemo: zl,
    useReducer: zl,
    useRef: zl,
    useState: zl,
    useDebugValue: zl,
    useDeferredValue: zl,
    useTransition: zl,
    useSyncExternalStore: zl,
    useId: zl,
    useHostTransitionStatus: zl,
    useFormState: zl,
    useActionState: zl,
    useOptimistic: zl,
    useMemoCache: zl,
    useCacheRefresh: zl
  };
  pn.useEffectEvent = zl;
  var Ho = {
    readContext: wl,
    use: Tu,
    useCallback: function(l, t) {
      return lt().memoizedState = [
        l,
        t === void 0 ? null : t
      ], l;
    },
    useContext: wl,
    useEffect: go,
    useImperativeHandle: function(l, t, a) {
      a = a != null ? a.concat([l]) : null, Nu(
        4194308,
        4,
        Ao.bind(null, t, l),
        a
      );
    },
    useLayoutEffect: function(l, t) {
      return Nu(4194308, 4, l, t);
    },
    useInsertionEffect: function(l, t) {
      Nu(4, 2, l, t);
    },
    useMemo: function(l, t) {
      var a = lt();
      t = t === void 0 ? null : t;
      var e = l();
      if (Ja) {
        ua(!0);
        try {
          l();
        } finally {
          ua(!1);
        }
      }
      return a.memoizedState = [e, t], e;
    },
    useReducer: function(l, t, a) {
      var e = lt();
      if (a !== void 0) {
        var n = a(t);
        if (Ja) {
          ua(!0);
          try {
            a(t);
          } finally {
            ua(!1);
          }
        }
      } else n = t;
      return e.memoizedState = e.baseState = n, l = {
        pending: null,
        lanes: 0,
        dispatch: null,
        lastRenderedReducer: l,
        lastRenderedState: n
      }, e.queue = l, l = l.dispatch = pm.bind(
        null,
        K,
        l
      ), [e.memoizedState, l];
    },
    useRef: function(l) {
      var t = lt();
      return l = { current: l }, t.memoizedState = l;
    },
    useState: function(l) {
      l = yc(l);
      var t = l.queue, a = Ro.bind(null, K, t);
      return t.dispatch = a, [l.memoizedState, a];
    },
    useDebugValue: gc,
    useDeferredValue: function(l, t) {
      var a = lt();
      return bc(a, l, t);
    },
    useTransition: function() {
      var l = yc(!1);
      return l = _o.bind(
        null,
        K,
        l.queue,
        !0,
        !1
      ), lt().memoizedState = l, [!1, l];
    },
    useSyncExternalStore: function(l, t, a) {
      var e = K, n = lt();
      if (P) {
        if (a === void 0)
          throw Error(o(407));
        a = a();
      } else {
        if (a = t(), pl === null)
          throw Error(o(349));
        (F & 127) !== 0 || to(e, t, a);
      }
      n.memoizedState = a;
      var u = { value: a, getSnapshot: t };
      return n.queue = u, go(eo.bind(null, e, u, l), [
        l
      ]), e.flags |= 2048, Ne(
        9,
        { destroy: void 0 },
        ao.bind(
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
      var l = lt(), t = pl.identifierPrefix;
      if (P) {
        var a = Bt, e = Lt;
        a = (e & ~(1 << 32 - rt(e) - 1)).toString(32) + a, t = "_" + t + "R_" + a, a = Au++, 0 < a && (t += "H" + a.toString(32)), t += "_";
      } else
        a = om++, t = "_" + t + "r_" + a.toString(32) + "_";
      return l.memoizedState = t;
    },
    useHostTransitionStatus: Ec,
    useFormState: mo,
    useActionState: mo,
    useOptimistic: function(l) {
      var t = lt();
      t.memoizedState = t.baseState = l;
      var a = {
        pending: null,
        lanes: 0,
        dispatch: null,
        lastRenderedReducer: null,
        lastRenderedState: null
      };
      return t.queue = a, t = Ac.bind(
        null,
        K,
        !0,
        a
      ), a.dispatch = t, [l, t];
    },
    useMemoCache: rc,
    useCacheRefresh: function() {
      return lt().memoizedState = vm.bind(
        null,
        K
      );
    },
    useEffectEvent: function(l) {
      var t = lt(), a = { impl: l };
      return t.memoizedState = a, function() {
        if ((il & 2) !== 0)
          throw Error(o(440));
        return a.impl.apply(void 0, arguments);
      };
    }
  }, xc = {
    readContext: wl,
    use: Tu,
    useCallback: To,
    useContext: wl,
    useEffect: pc,
    useImperativeHandle: xo,
    useInsertionEffect: So,
    useLayoutEffect: Eo,
    useMemo: zo,
    useReducer: zu,
    useRef: po,
    useState: function() {
      return zu(Wt);
    },
    useDebugValue: gc,
    useDeferredValue: function(l, t) {
      var a = Ul();
      return No(
        a,
        hl.memoizedState,
        l,
        t
      );
    },
    useTransition: function() {
      var l = zu(Wt)[0], t = Ul().memoizedState;
      return [
        typeof l == "boolean" ? l : yn(l),
        t
      ];
    },
    useSyncExternalStore: lo,
    useId: Mo,
    useHostTransitionStatus: Ec,
    useFormState: ho,
    useActionState: ho,
    useOptimistic: function(l, t) {
      var a = Ul();
      return io(a, hl, l, t);
    },
    useMemoCache: rc,
    useCacheRefresh: Do
  };
  xc.useEffectEvent = bo;
  var Lo = {
    readContext: wl,
    use: Tu,
    useCallback: To,
    useContext: wl,
    useEffect: pc,
    useImperativeHandle: xo,
    useInsertionEffect: So,
    useLayoutEffect: Eo,
    useMemo: zo,
    useReducer: hc,
    useRef: po,
    useState: function() {
      return hc(Wt);
    },
    useDebugValue: gc,
    useDeferredValue: function(l, t) {
      var a = Ul();
      return hl === null ? bc(a, l, t) : No(
        a,
        hl.memoizedState,
        l,
        t
      );
    },
    useTransition: function() {
      var l = hc(Wt)[0], t = Ul().memoizedState;
      return [
        typeof l == "boolean" ? l : yn(l),
        t
      ];
    },
    useSyncExternalStore: lo,
    useId: Mo,
    useHostTransitionStatus: Ec,
    useFormState: vo,
    useActionState: vo,
    useOptimistic: function(l, t) {
      var a = Ul();
      return hl !== null ? io(a, hl, l, t) : (a.baseState = l, [l, a.queue.dispatch]);
    },
    useMemoCache: rc,
    useCacheRefresh: Do
  };
  Lo.useEffectEvent = bo;
  function Tc(l, t, a, e) {
    t = l.memoizedState, a = a(e, t), a = a == null ? t : j({}, t, a), l.memoizedState = a, l.lanes === 0 && (l.updateQueue.baseState = a);
  }
  var zc = {
    enqueueSetState: function(l, t, a) {
      l = l._reactInternals;
      var e = bt(), n = ma(e);
      n.payload = t, a != null && (n.callback = a), t = ha(l, n, e), t !== null && (ot(t, l, e), dn(t, l, e));
    },
    enqueueReplaceState: function(l, t, a) {
      l = l._reactInternals;
      var e = bt(), n = ma(e);
      n.tag = 1, n.payload = t, a != null && (n.callback = a), t = ha(l, n, e), t !== null && (ot(t, l, e), dn(t, l, e));
    },
    enqueueForceUpdate: function(l, t) {
      l = l._reactInternals;
      var a = bt(), e = ma(a);
      e.tag = 2, t != null && (e.callback = t), t = ha(l, e, a), t !== null && (ot(t, l, a), dn(t, l, a));
    }
  };
  function Bo(l, t, a, e, n, u, i) {
    return l = l.stateNode, typeof l.shouldComponentUpdate == "function" ? l.shouldComponentUpdate(e, u, i) : t.prototype && t.prototype.isPureReactComponent ? !an(a, e) || !an(n, u) : !0;
  }
  function Yo(l, t, a, e) {
    l = t.state, typeof t.componentWillReceiveProps == "function" && t.componentWillReceiveProps(a, e), typeof t.UNSAFE_componentWillReceiveProps == "function" && t.UNSAFE_componentWillReceiveProps(a, e), t.state !== l && zc.enqueueReplaceState(t, t.state, null);
  }
  function ka(l, t) {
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
  function qo(l) {
    iu(l);
  }
  function Go(l) {
    console.error(l);
  }
  function Xo(l) {
    iu(l);
  }
  function Uu(l, t) {
    try {
      var a = l.onUncaughtError;
      a(t.value, { componentStack: t.stack });
    } catch (e) {
      setTimeout(function() {
        throw e;
      });
    }
  }
  function Qo(l, t, a) {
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
      Uu(l, t);
    }, a;
  }
  function Zo(l) {
    return l = ma(l), l.tag = 3, l;
  }
  function Vo(l, t, a, e) {
    var n = a.type.getDerivedStateFromError;
    if (typeof n == "function") {
      var u = e.value;
      l.payload = function() {
        return n(u);
      }, l.callback = function() {
        Qo(t, a, e);
      };
    }
    var i = a.stateNode;
    i !== null && typeof i.componentDidCatch == "function" && (l.callback = function() {
      Qo(t, a, e), typeof n != "function" && (Sa === null ? Sa = /* @__PURE__ */ new Set([this]) : Sa.add(this));
      var c = e.stack;
      this.componentDidCatch(e.value, {
        componentStack: c !== null ? c : ""
      });
    });
  }
  function gm(l, t, a, e, n) {
    if (a.flags |= 32768, e !== null && typeof e == "object" && typeof e.then == "function") {
      if (t = a.alternate, t !== null && ge(
        t,
        a,
        n,
        !0
      ), a = yt.current, a !== null) {
        switch (a.tag) {
          case 31:
          case 13:
            return Ot === null ? Xu() : a.alternate === null && Nl === 0 && (Nl = 3), a.flags &= -257, a.flags |= 65536, a.lanes = n, e === vu ? a.flags |= 16384 : (t = a.updateQueue, t === null ? a.updateQueue = /* @__PURE__ */ new Set([e]) : t.add(e), Fc(l, e, n)), !1;
          case 22:
            return a.flags |= 65536, e === vu ? a.flags |= 16384 : (t = a.updateQueue, t === null ? (t = {
              transitions: null,
              markerInstances: null,
              retryQueue: /* @__PURE__ */ new Set([e])
            }, a.updateQueue = t) : (a = t.retryQueue, a === null ? t.retryQueue = /* @__PURE__ */ new Set([e]) : a.add(e)), Fc(l, e, n)), !1;
        }
        throw Error(o(435, a.tag));
      }
      return Fc(l, e, n), Xu(), !1;
    }
    if (P)
      return t = yt.current, t !== null ? ((t.flags & 65536) === 0 && (t.flags |= 256), t.flags |= 65536, t.lanes = n, e !== Ki && (l = Error(o(422), { cause: e }), un(Tt(l, a)))) : (e !== Ki && (t = Error(o(423), {
        cause: e
      }), un(
        Tt(t, a)
      )), l = l.current.alternate, l.flags |= 65536, n &= -n, l.lanes |= n, e = Tt(e, a), n = Nc(
        l.stateNode,
        e,
        n
      ), ac(l, n), Nl !== 4 && (Nl = 2)), !1;
    var u = Error(o(520), { cause: e });
    if (u = Tt(u, a), zn === null ? zn = [u] : zn.push(u), Nl !== 4 && (Nl = 2), t === null) return !0;
    e = Tt(e, a), a = t;
    do {
      switch (a.tag) {
        case 3:
          return a.flags |= 65536, l = n & -n, a.lanes |= l, l = Nc(a.stateNode, e, l), ac(a, l), !1;
        case 1:
          if (t = a.type, u = a.stateNode, (a.flags & 128) === 0 && (typeof t.getDerivedStateFromError == "function" || u !== null && typeof u.componentDidCatch == "function" && (Sa === null || !Sa.has(u))))
            return a.flags |= 65536, n &= -n, a.lanes |= n, n = Zo(n), Vo(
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
  var _c = Error(o(461)), jl = !1;
  function Jl(l, t, a, e) {
    t.child = l === null ? Js(t, null, a, e) : wa(
      t,
      l.child,
      a,
      e
    );
  }
  function Ko(l, t, a, e, n) {
    a = a.render;
    var u = t.ref;
    if ("ref" in e) {
      var i = {};
      for (var c in e)
        c !== "ref" && (i[c] = e[c]);
    } else i = e;
    return Qa(t), e = fc(
      l,
      t,
      a,
      i,
      u,
      n
    ), c = sc(), l !== null && !jl ? (oc(l, t, n), $t(l, t, n)) : (P && c && Zi(t), t.flags |= 1, Jl(l, t, e, n), t.child);
  }
  function wo(l, t, a, e, n) {
    if (l === null) {
      var u = a.type;
      return typeof u == "function" && !Gi(u) && u.defaultProps === void 0 && a.compare === null ? (t.tag = 15, t.type = u, Jo(
        l,
        t,
        u,
        e,
        n
      )) : (l = ou(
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
      if (a = a.compare, a = a !== null ? a : an, a(i, e) && l.ref === t.ref)
        return $t(l, t, n);
    }
    return t.flags |= 1, l = Vt(u, e), l.ref = t.ref, l.return = t, t.child = l;
  }
  function Jo(l, t, a, e, n) {
    if (l !== null) {
      var u = l.memoizedProps;
      if (an(u, e) && l.ref === t.ref)
        if (jl = !1, t.pendingProps = e = u, Hc(l, n))
          (l.flags & 131072) !== 0 && (jl = !0);
        else
          return t.lanes = l.lanes, $t(l, t, n);
    }
    return Oc(
      l,
      t,
      a,
      e,
      n
    );
  }
  function ko(l, t, a, e) {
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
        return Wo(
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
        ), u !== null ? $s(t, u) : nc(), Fs(t);
      else
        return e = t.lanes = 536870912, Wo(
          l,
          t,
          u !== null ? u.baseLanes | a : a,
          a,
          e
        );
    } else
      u !== null ? (hu(t, u.cachePool), $s(t, u), va(), t.memoizedState = null) : (l !== null && hu(t, null), nc(), va());
    return Jl(l, t, n, a), t.child;
  }
  function gn(l, t) {
    return l !== null && l.tag === 22 || t.stateNode !== null || (t.stateNode = {
      _visibility: 1,
      _pendingMarkers: null,
      _retryCache: null,
      _transitions: null
    }), t.sibling;
  }
  function Wo(l, t, a, e, n) {
    var u = Ii();
    return u = u === null ? null : { parent: Rl._currentValue, pool: u }, t.memoizedState = {
      baseLanes: a,
      cachePool: u
    }, l !== null && hu(t, null), nc(), Fs(t), l !== null && ge(l, t, e, !0), t.childLanes = n, null;
  }
  function Mu(l, t) {
    return t = Ru(
      { mode: t.mode, children: t.children },
      l.mode
    ), t.ref = l.ref, l.child = t, t.return = l, t;
  }
  function $o(l, t, a) {
    return wa(t, l.child, null, a), l = Mu(t, t.pendingProps), l.flags |= 2, vt(t), t.memoizedState = null, l;
  }
  function bm(l, t, a) {
    var e = t.pendingProps, n = (t.flags & 128) !== 0;
    if (t.flags &= -129, l === null) {
      if (P) {
        if (e.mode === "hidden")
          return l = Mu(t, e), t.lanes = 536870912, gn(null, l);
        if (ic(t), (l = gl) ? (l = fr(
          l,
          _t
        ), l = l !== null && l.data === "&" ? l : null, l !== null && (t.memoizedState = {
          dehydrated: l,
          treeContext: fa !== null ? { id: Lt, overflow: Bt } : null,
          retryLane: 536870912,
          hydrationErrors: null
        }, a = Rs(l), a.return = t, t.child = a, Kl = t, gl = null)) : l = null, l === null) throw oa(t);
        return t.lanes = 536870912, null;
      }
      return Mu(t, e);
    }
    var u = l.memoizedState;
    if (u !== null) {
      var i = u.dehydrated;
      if (ic(t), n)
        if (t.flags & 256)
          t.flags &= -257, t = $o(
            l,
            t,
            a
          );
        else if (t.memoizedState !== null)
          t.child = l.child, t.flags |= 128, t = null;
        else throw Error(o(558));
      else if (jl || ge(l, t, a, !1), n = (a & l.childLanes) !== 0, jl || n) {
        if (e = pl, e !== null && (i = qf(e, a), i !== 0 && i !== u.retryLane))
          throw u.retryLane = i, Ya(l, i), ot(e, l, i), _c;
        Xu(), t = $o(
          l,
          t,
          a
        );
      } else
        l = u.treeContext, gl = Ut(i.nextSibling), Kl = t, P = !0, sa = null, _t = !1, l !== null && Hs(t, l), t = Mu(t, e), t.flags |= 4096;
      return t;
    }
    return l = Vt(l.child, {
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
    return Qa(t), a = fc(
      l,
      t,
      a,
      e,
      void 0,
      n
    ), e = sc(), l !== null && !jl ? (oc(l, t, n), $t(l, t, n)) : (P && e && Zi(t), t.flags |= 1, Jl(l, t, a, n), t.child);
  }
  function Fo(l, t, a, e, n, u) {
    return Qa(t), t.updateQueue = null, a = Ps(
      t,
      e,
      a,
      n
    ), Is(l), e = sc(), l !== null && !jl ? (oc(l, t, u), $t(l, t, u)) : (P && e && Zi(t), t.flags |= 1, Jl(l, t, a, u), t.child);
  }
  function Io(l, t, a, e, n) {
    if (Qa(t), t.stateNode === null) {
      var u = he, i = a.contextType;
      typeof i == "object" && i !== null && (u = wl(i)), u = new a(e, u), t.memoizedState = u.state !== null && u.state !== void 0 ? u.state : null, u.updater = zc, t.stateNode = u, u._reactInternals = t, u = t.stateNode, u.props = e, u.state = t.memoizedState, u.refs = {}, lc(t), i = a.contextType, u.context = typeof i == "object" && i !== null ? wl(i) : he, u.state = t.memoizedState, i = a.getDerivedStateFromProps, typeof i == "function" && (Tc(
        t,
        a,
        i,
        e
      ), u.state = t.memoizedState), typeof a.getDerivedStateFromProps == "function" || typeof u.getSnapshotBeforeUpdate == "function" || typeof u.UNSAFE_componentWillMount != "function" && typeof u.componentWillMount != "function" || (i = u.state, typeof u.componentWillMount == "function" && u.componentWillMount(), typeof u.UNSAFE_componentWillMount == "function" && u.UNSAFE_componentWillMount(), i !== u.state && zc.enqueueReplaceState(u, u.state, null), mn(t, e, u, n), rn(), u.state = t.memoizedState), typeof u.componentDidMount == "function" && (t.flags |= 4194308), e = !0;
    } else if (l === null) {
      u = t.stateNode;
      var c = t.memoizedProps, s = ka(a, c);
      u.props = s;
      var v = u.context, A = a.contextType;
      i = he, typeof A == "object" && A !== null && (i = wl(A));
      var z = a.getDerivedStateFromProps;
      A = typeof z == "function" || typeof u.getSnapshotBeforeUpdate == "function", c = t.pendingProps !== c, A || typeof u.UNSAFE_componentWillReceiveProps != "function" && typeof u.componentWillReceiveProps != "function" || (c || v !== i) && Yo(
        t,
        u,
        e,
        i
      ), ra = !1;
      var p = t.memoizedState;
      u.state = p, mn(t, e, u, n), rn(), v = t.memoizedState, c || p !== v || ra ? (typeof z == "function" && (Tc(
        t,
        a,
        z,
        e
      ), v = t.memoizedState), (s = ra || Bo(
        t,
        a,
        s,
        e,
        p,
        v,
        i
      )) ? (A || typeof u.UNSAFE_componentWillMount != "function" && typeof u.componentWillMount != "function" || (typeof u.componentWillMount == "function" && u.componentWillMount(), typeof u.UNSAFE_componentWillMount == "function" && u.UNSAFE_componentWillMount()), typeof u.componentDidMount == "function" && (t.flags |= 4194308)) : (typeof u.componentDidMount == "function" && (t.flags |= 4194308), t.memoizedProps = e, t.memoizedState = v), u.props = e, u.state = v, u.context = i, e = s) : (typeof u.componentDidMount == "function" && (t.flags |= 4194308), e = !1);
    } else {
      u = t.stateNode, tc(l, t), i = t.memoizedProps, A = ka(a, i), u.props = A, z = t.pendingProps, p = u.context, v = a.contextType, s = he, typeof v == "object" && v !== null && (s = wl(v)), c = a.getDerivedStateFromProps, (v = typeof c == "function" || typeof u.getSnapshotBeforeUpdate == "function") || typeof u.UNSAFE_componentWillReceiveProps != "function" && typeof u.componentWillReceiveProps != "function" || (i !== z || p !== s) && Yo(
        t,
        u,
        e,
        s
      ), ra = !1, p = t.memoizedState, u.state = p, mn(t, e, u, n), rn();
      var S = t.memoizedState;
      i !== z || p !== S || ra || l !== null && l.dependencies !== null && ru(l.dependencies) ? (typeof c == "function" && (Tc(
        t,
        a,
        c,
        e
      ), S = t.memoizedState), (A = ra || Bo(
        t,
        a,
        A,
        e,
        p,
        S,
        s
      ) || l !== null && l.dependencies !== null && ru(l.dependencies)) ? (v || typeof u.UNSAFE_componentWillUpdate != "function" && typeof u.componentWillUpdate != "function" || (typeof u.componentWillUpdate == "function" && u.componentWillUpdate(e, S, s), typeof u.UNSAFE_componentWillUpdate == "function" && u.UNSAFE_componentWillUpdate(
        e,
        S,
        s
      )), typeof u.componentDidUpdate == "function" && (t.flags |= 4), typeof u.getSnapshotBeforeUpdate == "function" && (t.flags |= 1024)) : (typeof u.componentDidUpdate != "function" || i === l.memoizedProps && p === l.memoizedState || (t.flags |= 4), typeof u.getSnapshotBeforeUpdate != "function" || i === l.memoizedProps && p === l.memoizedState || (t.flags |= 1024), t.memoizedProps = e, t.memoizedState = S), u.props = e, u.state = S, u.context = s, e = A) : (typeof u.componentDidUpdate != "function" || i === l.memoizedProps && p === l.memoizedState || (t.flags |= 4), typeof u.getSnapshotBeforeUpdate != "function" || i === l.memoizedProps && p === l.memoizedState || (t.flags |= 1024), e = !1);
    }
    return u = e, Du(l, t), e = (t.flags & 128) !== 0, u || e ? (u = t.stateNode, a = e && typeof a.getDerivedStateFromError != "function" ? null : u.render(), t.flags |= 1, l !== null && e ? (t.child = wa(
      t,
      l.child,
      null,
      n
    ), t.child = wa(
      t,
      null,
      a,
      n
    )) : Jl(l, t, a, n), t.memoizedState = u.state, l = t.child) : l = $t(
      l,
      t,
      n
    ), l;
  }
  function Po(l, t, a, e) {
    return Ga(), t.flags |= 256, Jl(l, t, a, e), t.child;
  }
  var Uc = {
    dehydrated: null,
    treeContext: null,
    retryLane: 0,
    hydrationErrors: null
  };
  function Mc(l) {
    return { baseLanes: l, cachePool: Xs() };
  }
  function Dc(l, t, a) {
    return l = l !== null ? l.childLanes & ~a : 0, t && (l |= gt), l;
  }
  function ld(l, t, a) {
    var e = t.pendingProps, n = !1, u = (t.flags & 128) !== 0, i;
    if ((i = u) || (i = l !== null && l.memoizedState === null ? !1 : (Ol.current & 2) !== 0), i && (n = !0, t.flags &= -129), i = (t.flags & 32) !== 0, t.flags &= -33, l === null) {
      if (P) {
        if (n ? ya(t) : va(), (l = gl) ? (l = fr(
          l,
          _t
        ), l = l !== null && l.data !== "&" ? l : null, l !== null && (t.memoizedState = {
          dehydrated: l,
          treeContext: fa !== null ? { id: Lt, overflow: Bt } : null,
          retryLane: 536870912,
          hydrationErrors: null
        }, a = Rs(l), a.return = t, t.child = a, Kl = t, gl = null)) : l = null, l === null) throw oa(t);
        return hf(l) ? t.lanes = 32 : t.lanes = 536870912, null;
      }
      var c = e.children;
      return e = e.fallback, n ? (va(), n = t.mode, c = Ru(
        { mode: "hidden", children: c },
        n
      ), e = qa(
        e,
        n,
        a,
        null
      ), c.return = t, e.return = t, c.sibling = e, t.child = c, e = t.child, e.memoizedState = Mc(a), e.childLanes = Dc(
        l,
        i,
        a
      ), t.memoizedState = Uc, gn(null, e)) : (ya(t), Rc(t, c));
    }
    var s = l.memoizedState;
    if (s !== null && (c = s.dehydrated, c !== null)) {
      if (u)
        t.flags & 256 ? (ya(t), t.flags &= -257, t = Cc(
          l,
          t,
          a
        )) : t.memoizedState !== null ? (va(), t.child = l.child, t.flags |= 128, t = null) : (va(), c = e.fallback, n = t.mode, e = Ru(
          { mode: "visible", children: e.children },
          n
        ), c = qa(
          c,
          n,
          a,
          null
        ), c.flags |= 2, e.return = t, c.return = t, e.sibling = c, t.child = e, wa(
          t,
          l.child,
          null,
          a
        ), e = t.child, e.memoizedState = Mc(a), e.childLanes = Dc(
          l,
          i,
          a
        ), t.memoizedState = Uc, t = gn(null, e));
      else if (ya(t), hf(c)) {
        if (i = c.nextSibling && c.nextSibling.dataset, i) var v = i.dgst;
        i = v, e = Error(o(419)), e.stack = "", e.digest = i, un({ value: e, source: null, stack: null }), t = Cc(
          l,
          t,
          a
        );
      } else if (jl || ge(l, t, a, !1), i = (a & l.childLanes) !== 0, jl || i) {
        if (i = pl, i !== null && (e = qf(i, a), e !== 0 && e !== s.retryLane))
          throw s.retryLane = e, Ya(l, e), ot(i, l, e), _c;
        mf(c) || Xu(), t = Cc(
          l,
          t,
          a
        );
      } else
        mf(c) ? (t.flags |= 192, t.child = l.child, t = null) : (l = s.treeContext, gl = Ut(
          c.nextSibling
        ), Kl = t, P = !0, sa = null, _t = !1, l !== null && Hs(t, l), t = Rc(
          t,
          e.children
        ), t.flags |= 4096);
      return t;
    }
    return n ? (va(), c = e.fallback, n = t.mode, s = l.child, v = s.sibling, e = Vt(s, {
      mode: "hidden",
      children: e.children
    }), e.subtreeFlags = s.subtreeFlags & 65011712, v !== null ? c = Vt(
      v,
      c
    ) : (c = qa(
      c,
      n,
      a,
      null
    ), c.flags |= 2), c.return = t, e.return = t, e.sibling = c, t.child = e, gn(null, e), e = t.child, c = l.child.memoizedState, c === null ? c = Mc(a) : (n = c.cachePool, n !== null ? (s = Rl._currentValue, n = n.parent !== s ? { parent: s, pool: s } : n) : n = Xs(), c = {
      baseLanes: c.baseLanes | a,
      cachePool: n
    }), e.memoizedState = c, e.childLanes = Dc(
      l,
      i,
      a
    ), t.memoizedState = Uc, gn(l.child, e)) : (ya(t), a = l.child, l = a.sibling, a = Vt(a, {
      mode: "visible",
      children: e.children
    }), a.return = t, a.sibling = null, l !== null && (i = t.deletions, i === null ? (t.deletions = [l], t.flags |= 16) : i.push(l)), t.child = a, t.memoizedState = null, a);
  }
  function Rc(l, t) {
    return t = Ru(
      { mode: "visible", children: t },
      l.mode
    ), t.return = l, l.child = t;
  }
  function Ru(l, t) {
    return l = ht(22, l, null, t), l.lanes = 0, l;
  }
  function Cc(l, t, a) {
    return wa(t, l.child, null, a), l = Rc(
      t,
      t.pendingProps.children
    ), l.flags |= 2, t.memoizedState = null, l;
  }
  function td(l, t, a) {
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
  function ad(l, t, a) {
    var e = t.pendingProps, n = e.revealOrder, u = e.tail;
    e = e.children;
    var i = Ol.current, c = (i & 2) !== 0;
    if (c ? (i = i & 1 | 2, t.flags |= 128) : i &= 1, O(Ol, i), Jl(l, t, e, a), e = P ? nn : 0, !c && l !== null && (l.flags & 128) !== 0)
      l: for (l = t.child; l !== null; ) {
        if (l.tag === 13)
          l.memoizedState !== null && td(l, a, t);
        else if (l.tag === 19)
          td(l, a, t);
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
          l = a.alternate, l !== null && Su(l) === null && (n = a), a = a.sibling;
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
          if (l = n.alternate, l !== null && Su(l) === null) {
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
  function $t(l, t, a) {
    if (l !== null && (t.dependencies = l.dependencies), ba |= t.lanes, (a & t.childLanes) === 0)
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
      for (l = t.child, a = Vt(l, l.pendingProps), t.child = a, a.return = t; l.sibling !== null; )
        l = l.sibling, a = a.sibling = Vt(l, l.pendingProps), a.return = t;
      a.sibling = null;
    }
    return t.child;
  }
  function Hc(l, t) {
    return (l.lanes & t) !== 0 ? !0 : (l = l.dependencies, !!(l !== null && ru(l)));
  }
  function Sm(l, t, a) {
    switch (t.tag) {
      case 3:
        Zl(t, t.stateNode.containerInfo), da(t, Rl, l.memoizedState.cache), Ga();
        break;
      case 27:
      case 5:
        St(t);
        break;
      case 4:
        Zl(t, t.stateNode.containerInfo);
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
          return e.dehydrated !== null ? (ya(t), t.flags |= 128, null) : (a & t.child.childLanes) !== 0 ? ld(l, t, a) : (ya(t), l = $t(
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
            return ad(
              l,
              t,
              a
            );
          t.flags |= 128;
        }
        if (n = t.memoizedState, n !== null && (n.rendering = null, n.tail = null, n.lastEffect = null), O(Ol, Ol.current), e) break;
        return null;
      case 22:
        return t.lanes = 0, ko(
          l,
          t,
          a,
          t.pendingProps
        );
      case 24:
        da(t, Rl, l.memoizedState.cache);
    }
    return $t(l, t, a);
  }
  function ed(l, t, a) {
    if (l !== null)
      if (l.memoizedProps !== t.pendingProps)
        jl = !0;
      else {
        if (!Hc(l, a) && (t.flags & 128) === 0)
          return jl = !1, Sm(
            l,
            t,
            a
          );
        jl = (l.flags & 131072) !== 0;
      }
    else
      jl = !1, P && (t.flags & 1048576) !== 0 && js(t, nn, t.index);
    switch (t.lanes = 0, t.tag) {
      case 16:
        l: {
          var e = t.pendingProps;
          if (l = Va(t.elementType), t.type = l, typeof l == "function")
            Gi(l) ? (e = ka(l, e), t.tag = 1, t = Io(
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
              if (n === _l) {
                t.tag = 11, t = Ko(
                  null,
                  t,
                  l,
                  e,
                  a
                );
                break l;
              } else if (n === H) {
                t.tag = 14, t = wo(
                  null,
                  t,
                  l,
                  e,
                  a
                );
                break l;
              }
            }
            throw t = et(l) || l, Error(o(306, t, ""));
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
        return e = t.type, n = ka(
          e,
          t.pendingProps
        ), Io(
          l,
          t,
          e,
          n,
          a
        );
      case 3:
        l: {
          if (Zl(
            t,
            t.stateNode.containerInfo
          ), l === null) throw Error(o(387));
          e = t.pendingProps;
          var u = t.memoizedState;
          n = u.element, tc(l, t), mn(t, e, null, a);
          var i = t.memoizedState;
          if (e = i.cache, da(t, Rl, e), e !== u.cache && Wi(
            t,
            [Rl],
            a,
            !0
          ), rn(), e = i.element, u.isDehydrated)
            if (u = {
              element: e,
              isDehydrated: !1,
              cache: i.cache
            }, t.updateQueue.baseState = u, t.memoizedState = u, t.flags & 256) {
              t = Po(
                l,
                t,
                e,
                a
              );
              break l;
            } else if (e !== n) {
              n = Tt(
                Error(o(424)),
                t
              ), un(n), t = Po(
                l,
                t,
                e,
                a
              );
              break l;
            } else
              for (l = t.stateNode.containerInfo, l.nodeType === 9 ? l = l.body : l = l.nodeName === "HTML" ? l.ownerDocument.body : l, gl = Ut(l.firstChild), Kl = t, P = !0, sa = null, _t = !0, a = Js(
                t,
                null,
                e,
                a
              ), t.child = a; a; )
                a.flags = a.flags & -3 | 4096, a = a.sibling;
          else {
            if (Ga(), e === n) {
              t = $t(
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
        return Du(l, t), l === null ? (a = hr(
          t.type,
          null,
          t.pendingProps,
          null
        )) ? t.memoizedState = a : P || (a = t.type, l = t.pendingProps, e = ku(
          k.current
        ).createElement(a), e[Vl] = t, e[nt] = l, kl(e, a, l), ql(e), t.stateNode = e) : t.memoizedState = hr(
          t.type,
          l.memoizedProps,
          t.pendingProps,
          l.memoizedState
        ), null;
      case 27:
        return St(t), l === null && P && (e = t.stateNode = dr(
          t.type,
          t.pendingProps,
          k.current
        ), Kl = t, _t = !0, n = gl, Ta(t.type) ? (yf = n, gl = Ut(e.firstChild)) : gl = n), Jl(
          l,
          t,
          t.pendingProps.children,
          a
        ), Du(l, t), l === null && (t.flags |= 4194304), t.child;
      case 5:
        return l === null && P && ((n = e = gl) && (e = $m(
          e,
          t.type,
          t.pendingProps,
          _t
        ), e !== null ? (t.stateNode = e, Kl = t, gl = Ut(e.firstChild), _t = !1, n = !0) : n = !1), n || oa(t)), St(t), n = t.type, u = t.pendingProps, i = l !== null ? l.memoizedProps : null, e = u.children, of(n, u) ? e = null : i !== null && of(n, i) && (t.flags |= 32), t.memoizedState !== null && (n = fc(
          l,
          t,
          dm,
          null,
          null,
          a
        ), Cn._currentValue = n), Du(l, t), Jl(l, t, e, a), t.child;
      case 6:
        return l === null && P && ((l = a = gl) && (a = Fm(
          a,
          t.pendingProps,
          _t
        ), a !== null ? (t.stateNode = a, Kl = t, gl = null, l = !0) : l = !1), l || oa(t)), null;
      case 13:
        return ld(l, t, a);
      case 4:
        return Zl(
          t,
          t.stateNode.containerInfo
        ), e = t.pendingProps, l === null ? t.child = wa(
          t,
          null,
          e,
          a
        ) : Jl(l, t, e, a), t.child;
      case 11:
        return Ko(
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
        return n = t.type._context, e = t.pendingProps.children, Qa(t), n = wl(n), e = e(n), t.flags |= 1, Jl(l, t, e, a), t.child;
      case 14:
        return wo(
          l,
          t,
          t.type,
          t.pendingProps,
          a
        );
      case 15:
        return Jo(
          l,
          t,
          t.type,
          t.pendingProps,
          a
        );
      case 19:
        return ad(l, t, a);
      case 31:
        return bm(l, t, a);
      case 22:
        return ko(
          l,
          t,
          a,
          t.pendingProps
        );
      case 24:
        return Qa(t), e = wl(Rl), l === null ? (n = Ii(), n === null && (n = pl, u = $i(), n.pooledCache = u, u.refCount++, u !== null && (n.pooledCacheLanes |= a), n = u), t.memoizedState = { parent: e, cache: n }, lc(t), da(t, Rl, n)) : ((l.lanes & a) !== 0 && (tc(l, t), mn(t, null, null, a), rn()), n = l.memoizedState, u = t.memoizedState, n.parent !== e ? (n = { parent: e, cache: e }, t.memoizedState = n, t.lanes === 0 && (t.memoizedState = t.updateQueue.baseState = n), da(t, Rl, e)) : (e = u.cache, da(t, Rl, e), e !== n.cache && Wi(
          t,
          [Rl],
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
  function Ft(l) {
    l.flags |= 4;
  }
  function Lc(l, t, a, e, n) {
    if ((t = (l.mode & 32) !== 0) && (t = !1), t) {
      if (l.flags |= 16777216, (n & 335544128) === n)
        if (l.stateNode.complete) l.flags |= 8192;
        else if (Md()) l.flags |= 8192;
        else
          throw Ka = vu, Pi;
    } else l.flags &= -16777217;
  }
  function nd(l, t) {
    if (t.type !== "stylesheet" || (t.state.loading & 4) !== 0)
      l.flags &= -16777217;
    else if (l.flags |= 16777216, !br(t))
      if (Md()) l.flags |= 8192;
      else
        throw Ka = vu, Pi;
  }
  function Cu(l, t) {
    t !== null && (l.flags |= 4), l.flags & 16384 && (t = l.tag !== 22 ? Lf() : 536870912, l.lanes |= t, Me |= t);
  }
  function bn(l, t) {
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
  function bl(l) {
    var t = l.alternate !== null && l.alternate.child === l.child, a = 0, e = 0;
    if (t)
      for (var n = l.child; n !== null; )
        a |= n.lanes | n.childLanes, e |= n.subtreeFlags & 65011712, e |= n.flags & 65011712, n.return = l, n = n.sibling;
    else
      for (n = l.child; n !== null; )
        a |= n.lanes | n.childLanes, e |= n.subtreeFlags, e |= n.flags, n.return = l, n = n.sibling;
    return l.subtreeFlags |= e, l.childLanes = a, t;
  }
  function Em(l, t, a) {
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
        return bl(t), null;
      case 1:
        return bl(t), null;
      case 3:
        return a = t.stateNode, e = null, l !== null && (e = l.memoizedState.cache), t.memoizedState.cache !== e && (t.flags |= 2048), Jt(Rl), cl(), a.pendingContext && (a.context = a.pendingContext, a.pendingContext = null), (l === null || l.child === null) && (pe(t) ? Ft(t) : l === null || l.memoizedState.isDehydrated && (t.flags & 256) === 0 || (t.flags |= 1024, wi())), bl(t), null;
      case 26:
        var n = t.type, u = t.memoizedState;
        return l === null ? (Ft(t), u !== null ? (bl(t), nd(t, u)) : (bl(t), Lc(
          t,
          n,
          null,
          e,
          a
        ))) : u ? u !== l.memoizedState ? (Ft(t), bl(t), nd(t, u)) : (bl(t), t.flags &= -16777217) : (l = l.memoizedProps, l !== e && Ft(t), bl(t), Lc(
          t,
          n,
          l,
          e,
          a
        )), null;
      case 27:
        if (Ma(t), a = k.current, n = t.type, l !== null && t.stateNode != null)
          l.memoizedProps !== e && Ft(t);
        else {
          if (!e) {
            if (t.stateNode === null)
              throw Error(o(166));
            return bl(t), null;
          }
          l = D.current, pe(t) ? Ls(t) : (l = dr(n, e, a), t.stateNode = l, Ft(t));
        }
        return bl(t), null;
      case 5:
        if (Ma(t), n = t.type, l !== null && t.stateNode != null)
          l.memoizedProps !== e && Ft(t);
        else {
          if (!e) {
            if (t.stateNode === null)
              throw Error(o(166));
            return bl(t), null;
          }
          if (u = D.current, pe(t))
            Ls(t);
          else {
            var i = ku(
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
            u[Vl] = t, u[nt] = e;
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
            e && Ft(t);
          }
        }
        return bl(t), Lc(
          t,
          t.type,
          l === null ? null : l.memoizedProps,
          t.pendingProps,
          a
        ), null;
      case 6:
        if (l && t.stateNode != null)
          l.memoizedProps !== e && Ft(t);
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
            l[Vl] = t, l = !!(l.nodeValue === a || e !== null && e.suppressHydrationWarning === !0 || lr(l.nodeValue, a)), l || oa(t, !0);
          } else
            l = ku(l).createTextNode(
              e
            ), l[Vl] = t, t.stateNode = l;
        }
        return bl(t), null;
      case 31:
        if (a = t.memoizedState, l === null || l.memoizedState !== null) {
          if (e = pe(t), a !== null) {
            if (l === null) {
              if (!e) throw Error(o(318));
              if (l = t.memoizedState, l = l !== null ? l.dehydrated : null, !l) throw Error(o(557));
              l[Vl] = t;
            } else
              Ga(), (t.flags & 128) === 0 && (t.memoizedState = null), t.flags |= 4;
            bl(t), l = !1;
          } else
            a = wi(), l !== null && l.memoizedState !== null && (l.memoizedState.hydrationErrors = a), l = !0;
          if (!l)
            return t.flags & 256 ? (vt(t), t) : (vt(t), null);
          if ((t.flags & 128) !== 0)
            throw Error(o(558));
        }
        return bl(t), null;
      case 13:
        if (e = t.memoizedState, l === null || l.memoizedState !== null && l.memoizedState.dehydrated !== null) {
          if (n = pe(t), e !== null && e.dehydrated !== null) {
            if (l === null) {
              if (!n) throw Error(o(318));
              if (n = t.memoizedState, n = n !== null ? n.dehydrated : null, !n) throw Error(o(317));
              n[Vl] = t;
            } else
              Ga(), (t.flags & 128) === 0 && (t.memoizedState = null), t.flags |= 4;
            bl(t), n = !1;
          } else
            n = wi(), l !== null && l.memoizedState !== null && (l.memoizedState.hydrationErrors = n), n = !0;
          if (!n)
            return t.flags & 256 ? (vt(t), t) : (vt(t), null);
        }
        return vt(t), (t.flags & 128) !== 0 ? (t.lanes = a, t) : (a = e !== null, l = l !== null && l.memoizedState !== null, a && (e = t.child, n = null, e.alternate !== null && e.alternate.memoizedState !== null && e.alternate.memoizedState.cachePool !== null && (n = e.alternate.memoizedState.cachePool.pool), u = null, e.memoizedState !== null && e.memoizedState.cachePool !== null && (u = e.memoizedState.cachePool.pool), u !== n && (e.flags |= 2048)), a !== l && a && (t.child.flags |= 8192), Cu(t, t.updateQueue), bl(t), null);
      case 4:
        return cl(), l === null && nf(t.stateNode.containerInfo), bl(t), null;
      case 10:
        return Jt(t.type), bl(t), null;
      case 19:
        if (N(Ol), e = t.memoizedState, e === null) return bl(t), null;
        if (n = (t.flags & 128) !== 0, u = e.rendering, u === null)
          if (n) bn(e, !1);
          else {
            if (Nl !== 0 || l !== null && (l.flags & 128) !== 0)
              for (l = t.child; l !== null; ) {
                if (u = Su(l), u !== null) {
                  for (t.flags |= 128, bn(e, !1), l = u.updateQueue, t.updateQueue = l, Cu(t, l), t.subtreeFlags = 0, l = a, a = t.child; a !== null; )
                    Ds(a, l), a = a.sibling;
                  return O(
                    Ol,
                    Ol.current & 1 | 2
                  ), P && Kt(t, e.treeForkCount), t.child;
                }
                l = l.sibling;
              }
            e.tail !== null && Pl() > Yu && (t.flags |= 128, n = !0, bn(e, !1), t.lanes = 4194304);
          }
        else {
          if (!n)
            if (l = Su(u), l !== null) {
              if (t.flags |= 128, n = !0, l = l.updateQueue, t.updateQueue = l, Cu(t, l), bn(e, !0), e.tail === null && e.tailMode === "hidden" && !u.alternate && !P)
                return bl(t), null;
            } else
              2 * Pl() - e.renderingStartTime > Yu && a !== 536870912 && (t.flags |= 128, n = !0, bn(e, !1), t.lanes = 4194304);
          e.isBackwards ? (u.sibling = t.child, t.child = u) : (l = e.last, l !== null ? l.sibling = u : t.child = u, e.last = u);
        }
        return e.tail !== null ? (l = e.tail, e.rendering = l, e.tail = l.sibling, e.renderingStartTime = Pl(), l.sibling = null, a = Ol.current, O(
          Ol,
          n ? a & 1 | 2 : a & 1
        ), P && Kt(t, e.treeForkCount), l) : (bl(t), null);
      case 22:
      case 23:
        return vt(t), uc(), e = t.memoizedState !== null, l !== null ? l.memoizedState !== null !== e && (t.flags |= 8192) : e && (t.flags |= 8192), e ? (a & 536870912) !== 0 && (t.flags & 128) === 0 && (bl(t), t.subtreeFlags & 6 && (t.flags |= 8192)) : bl(t), a = t.updateQueue, a !== null && Cu(t, a.retryQueue), a = null, l !== null && l.memoizedState !== null && l.memoizedState.cachePool !== null && (a = l.memoizedState.cachePool.pool), e = null, t.memoizedState !== null && t.memoizedState.cachePool !== null && (e = t.memoizedState.cachePool.pool), e !== a && (t.flags |= 2048), l !== null && N(Za), null;
      case 24:
        return a = null, l !== null && (a = l.memoizedState.cache), t.memoizedState.cache !== a && (t.flags |= 2048), Jt(Rl), bl(t), null;
      case 25:
        return null;
      case 30:
        return null;
    }
    throw Error(o(156, t.tag));
  }
  function Am(l, t) {
    switch (Vi(t), t.tag) {
      case 1:
        return l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 3:
        return Jt(Rl), cl(), l = t.flags, (l & 65536) !== 0 && (l & 128) === 0 ? (t.flags = l & -65537 | 128, t) : null;
      case 26:
      case 27:
      case 5:
        return Ma(t), null;
      case 31:
        if (t.memoizedState !== null) {
          if (vt(t), t.alternate === null)
            throw Error(o(340));
          Ga();
        }
        return l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 13:
        if (vt(t), l = t.memoizedState, l !== null && l.dehydrated !== null) {
          if (t.alternate === null)
            throw Error(o(340));
          Ga();
        }
        return l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 19:
        return N(Ol), null;
      case 4:
        return cl(), null;
      case 10:
        return Jt(t.type), null;
      case 22:
      case 23:
        return vt(t), uc(), l !== null && N(Za), l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 24:
        return Jt(Rl), null;
      case 25:
        return null;
      default:
        return null;
    }
  }
  function ud(l, t) {
    switch (Vi(t), t.tag) {
      case 3:
        Jt(Rl), cl();
        break;
      case 26:
      case 27:
      case 5:
        Ma(t);
        break;
      case 4:
        cl();
        break;
      case 31:
        t.memoizedState !== null && vt(t);
        break;
      case 13:
        vt(t);
        break;
      case 19:
        N(Ol);
        break;
      case 10:
        Jt(t.type);
        break;
      case 22:
      case 23:
        vt(t), uc(), l !== null && N(Za);
        break;
      case 24:
        Jt(Rl);
    }
  }
  function Sn(l, t) {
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
      dl(t, t.return, c);
    }
  }
  function pa(l, t, a) {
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
              var s = a, v = c;
              try {
                v();
              } catch (A) {
                dl(
                  n,
                  s,
                  A
                );
              }
            }
          }
          e = e.next;
        } while (e !== u);
      }
    } catch (A) {
      dl(t, t.return, A);
    }
  }
  function id(l) {
    var t = l.updateQueue;
    if (t !== null) {
      var a = l.stateNode;
      try {
        Ws(t, a);
      } catch (e) {
        dl(l, l.return, e);
      }
    }
  }
  function cd(l, t, a) {
    a.props = ka(
      l.type,
      l.memoizedProps
    ), a.state = l.memoizedState;
    try {
      a.componentWillUnmount();
    } catch (e) {
      dl(l, t, e);
    }
  }
  function En(l, t) {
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
      dl(l, t, n);
    }
  }
  function Yt(l, t) {
    var a = l.ref, e = l.refCleanup;
    if (a !== null)
      if (typeof e == "function")
        try {
          e();
        } catch (n) {
          dl(l, t, n);
        } finally {
          l.refCleanup = null, l = l.alternate, l != null && (l.refCleanup = null);
        }
      else if (typeof a == "function")
        try {
          a(null);
        } catch (n) {
          dl(l, t, n);
        }
      else a.current = null;
  }
  function fd(l) {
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
      dl(l, l.return, n);
    }
  }
  function Bc(l, t, a) {
    try {
      var e = l.stateNode;
      Vm(e, l.type, a, t), e[nt] = t;
    } catch (n) {
      dl(l, l.return, n);
    }
  }
  function sd(l) {
    return l.tag === 5 || l.tag === 3 || l.tag === 26 || l.tag === 27 && Ta(l.type) || l.tag === 4;
  }
  function Yc(l) {
    l: for (; ; ) {
      for (; l.sibling === null; ) {
        if (l.return === null || sd(l.return)) return null;
        l = l.return;
      }
      for (l.sibling.return = l.return, l = l.sibling; l.tag !== 5 && l.tag !== 6 && l.tag !== 18; ) {
        if (l.tag === 27 && Ta(l.type) || l.flags & 2 || l.child === null || l.tag === 4) continue l;
        l.child.return = l, l = l.child;
      }
      if (!(l.flags & 2)) return l.stateNode;
    }
  }
  function qc(l, t, a) {
    var e = l.tag;
    if (e === 5 || e === 6)
      l = l.stateNode, t ? (a.nodeType === 9 ? a.body : a.nodeName === "HTML" ? a.ownerDocument.body : a).insertBefore(l, t) : (t = a.nodeType === 9 ? a.body : a.nodeName === "HTML" ? a.ownerDocument.body : a, t.appendChild(l), a = a._reactRootContainer, a != null || t.onclick !== null || (t.onclick = Qt));
    else if (e !== 4 && (e === 27 && Ta(l.type) && (a = l.stateNode, t = null), l = l.child, l !== null))
      for (qc(l, t, a), l = l.sibling; l !== null; )
        qc(l, t, a), l = l.sibling;
  }
  function ju(l, t, a) {
    var e = l.tag;
    if (e === 5 || e === 6)
      l = l.stateNode, t ? a.insertBefore(l, t) : a.appendChild(l);
    else if (e !== 4 && (e === 27 && Ta(l.type) && (a = l.stateNode), l = l.child, l !== null))
      for (ju(l, t, a), l = l.sibling; l !== null; )
        ju(l, t, a), l = l.sibling;
  }
  function od(l) {
    var t = l.stateNode, a = l.memoizedProps;
    try {
      for (var e = l.type, n = t.attributes; n.length; )
        t.removeAttributeNode(n[0]);
      kl(t, e, a), t[Vl] = l, t[nt] = a;
    } catch (u) {
      dl(l, l.return, u);
    }
  }
  var It = !1, Hl = !1, Gc = !1, dd = typeof WeakSet == "function" ? WeakSet : Set, Gl = null;
  function xm(l, t) {
    if (l = l.containerInfo, ff = ti, l = As(l), Ci(l)) {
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
            var i = 0, c = -1, s = -1, v = 0, A = 0, z = l, p = null;
            t: for (; ; ) {
              for (var S; z !== a || n !== 0 && z.nodeType !== 3 || (c = i + n), z !== u || e !== 0 && z.nodeType !== 3 || (s = i + e), z.nodeType === 3 && (i += z.nodeValue.length), (S = z.firstChild) !== null; )
                p = z, z = S;
              for (; ; ) {
                if (z === l) break t;
                if (p === a && ++v === n && (c = i), p === u && ++A === e && (s = i), (S = z.nextSibling) !== null) break;
                z = p, p = z.parentNode;
              }
              z = S;
            }
            a = c === -1 || s === -1 ? null : { start: c, end: s };
          } else a = null;
        }
      a = a || { start: 0, end: 0 };
    } else a = null;
    for (sf = { focusedElem: l, selectionRange: a }, ti = !1, Gl = t; Gl !== null; )
      if (t = Gl, l = t.child, (t.subtreeFlags & 1028) !== 0 && l !== null)
        l.return = t, Gl = l;
      else
        for (; Gl !== null; ) {
          switch (t = Gl, u = t.alternate, l = t.flags, t.tag) {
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
                  var M = ka(
                    a.type,
                    n
                  );
                  l = e.getSnapshotBeforeUpdate(
                    M,
                    u
                  ), e.__reactInternalSnapshotBeforeUpdate = l;
                } catch (q) {
                  dl(
                    a,
                    a.return,
                    q
                  );
                }
              }
              break;
            case 3:
              if ((l & 1024) !== 0) {
                if (l = t.stateNode.containerInfo, a = l.nodeType, a === 9)
                  rf(l);
                else if (a === 1)
                  switch (l.nodeName) {
                    case "HEAD":
                    case "HTML":
                    case "BODY":
                      rf(l);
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
            l.return = t.return, Gl = l;
            break;
          }
          Gl = t.return;
        }
  }
  function rd(l, t, a) {
    var e = a.flags;
    switch (a.tag) {
      case 0:
      case 11:
      case 15:
        la(l, a), e & 4 && Sn(5, a);
        break;
      case 1:
        if (la(l, a), e & 4)
          if (l = a.stateNode, t === null)
            try {
              l.componentDidMount();
            } catch (i) {
              dl(a, a.return, i);
            }
          else {
            var n = ka(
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
              dl(
                a,
                a.return,
                i
              );
            }
          }
        e & 64 && id(a), e & 512 && En(a, a.return);
        break;
      case 3:
        if (la(l, a), e & 64 && (l = a.updateQueue, l !== null)) {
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
            Ws(l, t);
          } catch (i) {
            dl(a, a.return, i);
          }
        }
        break;
      case 27:
        t === null && e & 4 && od(a);
      case 26:
      case 5:
        la(l, a), t === null && e & 4 && fd(a), e & 512 && En(a, a.return);
        break;
      case 12:
        la(l, a);
        break;
      case 31:
        la(l, a), e & 4 && yd(l, a);
        break;
      case 13:
        la(l, a), e & 4 && vd(l, a), e & 64 && (l = a.memoizedState, l !== null && (l = l.dehydrated, l !== null && (a = Rm.bind(
          null,
          a
        ), Im(l, a))));
        break;
      case 22:
        if (e = a.memoizedState !== null || It, !e) {
          t = t !== null && t.memoizedState !== null || Hl, n = It;
          var u = Hl;
          It = e, (Hl = t) && !u ? ta(
            l,
            a,
            (a.subtreeFlags & 8772) !== 0
          ) : la(l, a), It = n, Hl = u;
        }
        break;
      case 30:
        break;
      default:
        la(l, a);
    }
  }
  function md(l) {
    var t = l.alternate;
    t !== null && (l.alternate = null, md(t)), l.child = null, l.deletions = null, l.sibling = null, l.tag === 5 && (t = l.stateNode, t !== null && vi(t)), l.stateNode = null, l.return = null, l.dependencies = null, l.memoizedProps = null, l.memoizedState = null, l.pendingProps = null, l.stateNode = null, l.updateQueue = null;
  }
  var Sl = null, it = !1;
  function Pt(l, t, a) {
    for (a = a.child; a !== null; )
      hd(l, t, a), a = a.sibling;
  }
  function hd(l, t, a) {
    if (dt && typeof dt.onCommitFiberUnmount == "function")
      try {
        dt.onCommitFiberUnmount(Ve, a);
      } catch {
      }
    switch (a.tag) {
      case 26:
        Hl || Yt(a, t), Pt(
          l,
          t,
          a
        ), a.memoizedState ? a.memoizedState.count-- : a.stateNode && (a = a.stateNode, a.parentNode.removeChild(a));
        break;
      case 27:
        Hl || Yt(a, t);
        var e = Sl, n = it;
        Ta(a.type) && (Sl = a.stateNode, it = !1), Pt(
          l,
          t,
          a
        ), Mn(a.stateNode), Sl = e, it = n;
        break;
      case 5:
        Hl || Yt(a, t);
      case 6:
        if (e = Sl, n = it, Sl = null, Pt(
          l,
          t,
          a
        ), Sl = e, it = n, Sl !== null)
          if (it)
            try {
              (Sl.nodeType === 9 ? Sl.body : Sl.nodeName === "HTML" ? Sl.ownerDocument.body : Sl).removeChild(a.stateNode);
            } catch (u) {
              dl(
                a,
                t,
                u
              );
            }
          else
            try {
              Sl.removeChild(a.stateNode);
            } catch (u) {
              dl(
                a,
                t,
                u
              );
            }
        break;
      case 18:
        Sl !== null && (it ? (l = Sl, ir(
          l.nodeType === 9 ? l.body : l.nodeName === "HTML" ? l.ownerDocument.body : l,
          a.stateNode
        ), Ye(l)) : ir(Sl, a.stateNode));
        break;
      case 4:
        e = Sl, n = it, Sl = a.stateNode.containerInfo, it = !0, Pt(
          l,
          t,
          a
        ), Sl = e, it = n;
        break;
      case 0:
      case 11:
      case 14:
      case 15:
        pa(2, a, t), Hl || pa(4, a, t), Pt(
          l,
          t,
          a
        );
        break;
      case 1:
        Hl || (Yt(a, t), e = a.stateNode, typeof e.componentWillUnmount == "function" && cd(
          a,
          t,
          e
        )), Pt(
          l,
          t,
          a
        );
        break;
      case 21:
        Pt(
          l,
          t,
          a
        );
        break;
      case 22:
        Hl = (e = Hl) || a.memoizedState !== null, Pt(
          l,
          t,
          a
        ), Hl = e;
        break;
      default:
        Pt(
          l,
          t,
          a
        );
    }
  }
  function yd(l, t) {
    if (t.memoizedState === null && (l = t.alternate, l !== null && (l = l.memoizedState, l !== null))) {
      l = l.dehydrated;
      try {
        Ye(l);
      } catch (a) {
        dl(t, t.return, a);
      }
    }
  }
  function vd(l, t) {
    if (t.memoizedState === null && (l = t.alternate, l !== null && (l = l.memoizedState, l !== null && (l = l.dehydrated, l !== null))))
      try {
        Ye(l);
      } catch (a) {
        dl(t, t.return, a);
      }
  }
  function Tm(l) {
    switch (l.tag) {
      case 31:
      case 13:
      case 19:
        var t = l.stateNode;
        return t === null && (t = l.stateNode = new dd()), t;
      case 22:
        return l = l.stateNode, t = l._retryCache, t === null && (t = l._retryCache = new dd()), t;
      default:
        throw Error(o(435, l.tag));
    }
  }
  function Hu(l, t) {
    var a = Tm(l);
    t.forEach(function(e) {
      if (!a.has(e)) {
        a.add(e);
        var n = Cm.bind(null, l, e);
        e.then(n, n);
      }
    });
  }
  function ct(l, t) {
    var a = t.deletions;
    if (a !== null)
      for (var e = 0; e < a.length; e++) {
        var n = a[e], u = l, i = t, c = i;
        l: for (; c !== null; ) {
          switch (c.tag) {
            case 27:
              if (Ta(c.type)) {
                Sl = c.stateNode, it = !1;
                break l;
              }
              break;
            case 5:
              Sl = c.stateNode, it = !1;
              break l;
            case 3:
            case 4:
              Sl = c.stateNode.containerInfo, it = !0;
              break l;
          }
          c = c.return;
        }
        if (Sl === null) throw Error(o(160));
        hd(u, i, n), Sl = null, it = !1, u = n.alternate, u !== null && (u.return = null), n.return = null;
      }
    if (t.subtreeFlags & 13886)
      for (t = t.child; t !== null; )
        pd(t, l), t = t.sibling;
  }
  var jt = null;
  function pd(l, t) {
    var a = l.alternate, e = l.flags;
    switch (l.tag) {
      case 0:
      case 11:
      case 14:
      case 15:
        ct(t, l), ft(l), e & 4 && (pa(3, l, l.return), Sn(3, l), pa(5, l, l.return));
        break;
      case 1:
        ct(t, l), ft(l), e & 512 && (Hl || a === null || Yt(a, a.return)), e & 64 && It && (l = l.updateQueue, l !== null && (e = l.callbacks, e !== null && (a = l.shared.hiddenCallbacks, l.shared.hiddenCallbacks = a === null ? e : a.concat(e))));
        break;
      case 26:
        var n = jt;
        if (ct(t, l), ft(l), e & 512 && (Hl || a === null || Yt(a, a.return)), e & 4) {
          var u = a !== null ? a.memoizedState : null;
          if (e = l.memoizedState, a === null)
            if (e === null)
              if (l.stateNode === null) {
                l: {
                  e = l.type, a = l.memoizedProps, n = n.ownerDocument || n;
                  t: switch (e) {
                    case "title":
                      u = n.getElementsByTagName("title")[0], (!u || u[Je] || u[Vl] || u.namespaceURI === "http://www.w3.org/2000/svg" || u.hasAttribute("itemprop")) && (u = n.createElement(e), n.head.insertBefore(
                        u,
                        n.querySelector("head > title")
                      )), kl(u, e, a), u[Vl] = l, ql(u), e = u;
                      break l;
                    case "link":
                      var i = pr(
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
                      if (i = pr(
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
                  u[Vl] = l, ql(u), e = u;
                }
                l.stateNode = e;
              } else
                gr(
                  n,
                  l.type,
                  l.stateNode
                );
            else
              l.stateNode = vr(
                n,
                e,
                l.memoizedProps
              );
          else
            u !== e ? (u === null ? a.stateNode !== null && (a = a.stateNode, a.parentNode.removeChild(a)) : u.count--, e === null ? gr(
              n,
              l.type,
              l.stateNode
            ) : vr(
              n,
              e,
              l.memoizedProps
            )) : e === null && l.stateNode !== null && Bc(
              l,
              l.memoizedProps,
              a.memoizedProps
            );
        }
        break;
      case 27:
        ct(t, l), ft(l), e & 512 && (Hl || a === null || Yt(a, a.return)), a !== null && e & 4 && Bc(
          l,
          l.memoizedProps,
          a.memoizedProps
        );
        break;
      case 5:
        if (ct(t, l), ft(l), e & 512 && (Hl || a === null || Yt(a, a.return)), l.flags & 32) {
          n = l.stateNode;
          try {
            ce(n, "");
          } catch (M) {
            dl(l, l.return, M);
          }
        }
        e & 4 && l.stateNode != null && (n = l.memoizedProps, Bc(
          l,
          n,
          a !== null ? a.memoizedProps : n
        )), e & 1024 && (Gc = !0);
        break;
      case 6:
        if (ct(t, l), ft(l), e & 4) {
          if (l.stateNode === null)
            throw Error(o(162));
          e = l.memoizedProps, a = l.stateNode;
          try {
            a.nodeValue = e;
          } catch (M) {
            dl(l, l.return, M);
          }
        }
        break;
      case 3:
        if (Fu = null, n = jt, jt = Wu(t.containerInfo), ct(t, l), jt = n, ft(l), e & 4 && a !== null && a.memoizedState.isDehydrated)
          try {
            Ye(t.containerInfo);
          } catch (M) {
            dl(l, l.return, M);
          }
        Gc && (Gc = !1, gd(l));
        break;
      case 4:
        e = jt, jt = Wu(
          l.stateNode.containerInfo
        ), ct(t, l), ft(l), jt = e;
        break;
      case 12:
        ct(t, l), ft(l);
        break;
      case 31:
        ct(t, l), ft(l), e & 4 && (e = l.updateQueue, e !== null && (l.updateQueue = null, Hu(l, e)));
        break;
      case 13:
        ct(t, l), ft(l), l.child.flags & 8192 && l.memoizedState !== null != (a !== null && a.memoizedState !== null) && (Bu = Pl()), e & 4 && (e = l.updateQueue, e !== null && (l.updateQueue = null, Hu(l, e)));
        break;
      case 22:
        n = l.memoizedState !== null;
        var s = a !== null && a.memoizedState !== null, v = It, A = Hl;
        if (It = v || n, Hl = A || s, ct(t, l), Hl = A, It = v, ft(l), e & 8192)
          l: for (t = l.stateNode, t._visibility = n ? t._visibility & -2 : t._visibility | 1, n && (a === null || s || It || Hl || Wa(l)), a = null, t = l; ; ) {
            if (t.tag === 5 || t.tag === 26) {
              if (a === null) {
                s = a = t;
                try {
                  if (u = s.stateNode, n)
                    i = u.style, typeof i.setProperty == "function" ? i.setProperty("display", "none", "important") : i.display = "none";
                  else {
                    c = s.stateNode;
                    var z = s.memoizedProps.style, p = z != null && z.hasOwnProperty("display") ? z.display : null;
                    c.style.display = p == null || typeof p == "boolean" ? "" : ("" + p).trim();
                  }
                } catch (M) {
                  dl(s, s.return, M);
                }
              }
            } else if (t.tag === 6) {
              if (a === null) {
                s = t;
                try {
                  s.stateNode.nodeValue = n ? "" : s.memoizedProps;
                } catch (M) {
                  dl(s, s.return, M);
                }
              }
            } else if (t.tag === 18) {
              if (a === null) {
                s = t;
                try {
                  var S = s.stateNode;
                  n ? cr(S, !0) : cr(s.stateNode, !1);
                } catch (M) {
                  dl(s, s.return, M);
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
        e & 4 && (e = l.updateQueue, e !== null && (a = e.retryQueue, a !== null && (e.retryQueue = null, Hu(l, a))));
        break;
      case 19:
        ct(t, l), ft(l), e & 4 && (e = l.updateQueue, e !== null && (l.updateQueue = null, Hu(l, e)));
        break;
      case 30:
        break;
      case 21:
        break;
      default:
        ct(t, l), ft(l);
    }
  }
  function ft(l) {
    var t = l.flags;
    if (t & 2) {
      try {
        for (var a, e = l.return; e !== null; ) {
          if (sd(e)) {
            a = e;
            break;
          }
          e = e.return;
        }
        if (a == null) throw Error(o(160));
        switch (a.tag) {
          case 27:
            var n = a.stateNode, u = Yc(l);
            ju(l, u, n);
            break;
          case 5:
            var i = a.stateNode;
            a.flags & 32 && (ce(i, ""), a.flags &= -33);
            var c = Yc(l);
            ju(l, c, i);
            break;
          case 3:
          case 4:
            var s = a.stateNode.containerInfo, v = Yc(l);
            qc(
              l,
              v,
              s
            );
            break;
          default:
            throw Error(o(161));
        }
      } catch (A) {
        dl(l, l.return, A);
      }
      l.flags &= -3;
    }
    t & 4096 && (l.flags &= -4097);
  }
  function gd(l) {
    if (l.subtreeFlags & 1024)
      for (l = l.child; l !== null; ) {
        var t = l;
        gd(t), t.tag === 5 && t.flags & 1024 && t.stateNode.reset(), l = l.sibling;
      }
  }
  function la(l, t) {
    if (t.subtreeFlags & 8772)
      for (t = t.child; t !== null; )
        rd(l, t.alternate, t), t = t.sibling;
  }
  function Wa(l) {
    for (l = l.child; l !== null; ) {
      var t = l;
      switch (t.tag) {
        case 0:
        case 11:
        case 14:
        case 15:
          pa(4, t, t.return), Wa(t);
          break;
        case 1:
          Yt(t, t.return);
          var a = t.stateNode;
          typeof a.componentWillUnmount == "function" && cd(
            t,
            t.return,
            a
          ), Wa(t);
          break;
        case 27:
          Mn(t.stateNode);
        case 26:
        case 5:
          Yt(t, t.return), Wa(t);
          break;
        case 22:
          t.memoizedState === null && Wa(t);
          break;
        case 30:
          Wa(t);
          break;
        default:
          Wa(t);
      }
      l = l.sibling;
    }
  }
  function ta(l, t, a) {
    for (a = a && (t.subtreeFlags & 8772) !== 0, t = t.child; t !== null; ) {
      var e = t.alternate, n = l, u = t, i = u.flags;
      switch (u.tag) {
        case 0:
        case 11:
        case 15:
          ta(
            n,
            u,
            a
          ), Sn(4, u);
          break;
        case 1:
          if (ta(
            n,
            u,
            a
          ), e = u, n = e.stateNode, typeof n.componentDidMount == "function")
            try {
              n.componentDidMount();
            } catch (v) {
              dl(e, e.return, v);
            }
          if (e = u, n = e.updateQueue, n !== null) {
            var c = e.stateNode;
            try {
              var s = n.shared.hiddenCallbacks;
              if (s !== null)
                for (n.shared.hiddenCallbacks = null, n = 0; n < s.length; n++)
                  ks(s[n], c);
            } catch (v) {
              dl(e, e.return, v);
            }
          }
          a && i & 64 && id(u), En(u, u.return);
          break;
        case 27:
          od(u);
        case 26:
        case 5:
          ta(
            n,
            u,
            a
          ), a && e === null && i & 4 && fd(u), En(u, u.return);
          break;
        case 12:
          ta(
            n,
            u,
            a
          );
          break;
        case 31:
          ta(
            n,
            u,
            a
          ), a && i & 4 && yd(n, u);
          break;
        case 13:
          ta(
            n,
            u,
            a
          ), a && i & 4 && vd(n, u);
          break;
        case 22:
          u.memoizedState === null && ta(
            n,
            u,
            a
          ), En(u, u.return);
          break;
        case 30:
          break;
        default:
          ta(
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
    l !== null && l.memoizedState !== null && l.memoizedState.cachePool !== null && (a = l.memoizedState.cachePool.pool), l = null, t.memoizedState !== null && t.memoizedState.cachePool !== null && (l = t.memoizedState.cachePool.pool), l !== a && (l != null && l.refCount++, a != null && cn(a));
  }
  function Qc(l, t) {
    l = null, t.alternate !== null && (l = t.alternate.memoizedState.cache), t = t.memoizedState.cache, t !== l && (t.refCount++, l != null && cn(l));
  }
  function Ht(l, t, a, e) {
    if (t.subtreeFlags & 10256)
      for (t = t.child; t !== null; )
        bd(
          l,
          t,
          a,
          e
        ), t = t.sibling;
  }
  function bd(l, t, a, e) {
    var n = t.flags;
    switch (t.tag) {
      case 0:
      case 11:
      case 15:
        Ht(
          l,
          t,
          a,
          e
        ), n & 2048 && Sn(9, t);
        break;
      case 1:
        Ht(
          l,
          t,
          a,
          e
        );
        break;
      case 3:
        Ht(
          l,
          t,
          a,
          e
        ), n & 2048 && (l = null, t.alternate !== null && (l = t.alternate.memoizedState.cache), t = t.memoizedState.cache, t !== l && (t.refCount++, l != null && cn(l)));
        break;
      case 12:
        if (n & 2048) {
          Ht(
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
            dl(t, t.return, s);
          }
        } else
          Ht(
            l,
            t,
            a,
            e
          );
        break;
      case 31:
        Ht(
          l,
          t,
          a,
          e
        );
        break;
      case 13:
        Ht(
          l,
          t,
          a,
          e
        );
        break;
      case 23:
        break;
      case 22:
        u = t.stateNode, i = t.alternate, t.memoizedState !== null ? u._visibility & 2 ? Ht(
          l,
          t,
          a,
          e
        ) : An(l, t) : u._visibility & 2 ? Ht(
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
        Ht(
          l,
          t,
          a,
          e
        ), n & 2048 && Qc(t.alternate, t);
        break;
      default:
        Ht(
          l,
          t,
          a,
          e
        );
    }
  }
  function _e(l, t, a, e, n) {
    for (n = n && ((t.subtreeFlags & 10256) !== 0 || !1), t = t.child; t !== null; ) {
      var u = l, i = t, c = a, s = e, v = i.flags;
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
          ), Sn(8, i);
          break;
        case 23:
          break;
        case 22:
          var A = i.stateNode;
          i.memoizedState !== null ? A._visibility & 2 ? _e(
            u,
            i,
            c,
            s,
            n
          ) : An(
            u,
            i
          ) : (A._visibility |= 2, _e(
            u,
            i,
            c,
            s,
            n
          )), n && v & 2048 && Xc(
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
          ), n && v & 2048 && Qc(i.alternate, i);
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
  var xn = 8192;
  function Oe(l, t, a) {
    if (l.subtreeFlags & xn)
      for (l = l.child; l !== null; )
        Sd(
          l,
          t,
          a
        ), l = l.sibling;
  }
  function Sd(l, t, a) {
    switch (l.tag) {
      case 26:
        Oe(
          l,
          t,
          a
        ), l.flags & xn && l.memoizedState !== null && oh(
          a,
          jt,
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
        var e = jt;
        jt = Wu(l.stateNode.containerInfo), Oe(
          l,
          t,
          a
        ), jt = e;
        break;
      case 22:
        l.memoizedState === null && (e = l.alternate, e !== null && e.memoizedState !== null ? (e = xn, xn = 16777216, Oe(
          l,
          t,
          a
        ), xn = e) : Oe(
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
  function Ed(l) {
    var t = l.alternate;
    if (t !== null && (l = t.child, l !== null)) {
      t.child = null;
      do
        t = l.sibling, l.sibling = null, l = t;
      while (l !== null);
    }
  }
  function Tn(l) {
    var t = l.deletions;
    if ((l.flags & 16) !== 0) {
      if (t !== null)
        for (var a = 0; a < t.length; a++) {
          var e = t[a];
          Gl = e, xd(
            e,
            l
          );
        }
      Ed(l);
    }
    if (l.subtreeFlags & 10256)
      for (l = l.child; l !== null; )
        Ad(l), l = l.sibling;
  }
  function Ad(l) {
    switch (l.tag) {
      case 0:
      case 11:
      case 15:
        Tn(l), l.flags & 2048 && pa(9, l, l.return);
        break;
      case 3:
        Tn(l);
        break;
      case 12:
        Tn(l);
        break;
      case 22:
        var t = l.stateNode;
        l.memoizedState !== null && t._visibility & 2 && (l.return === null || l.return.tag !== 13) ? (t._visibility &= -3, Lu(l)) : Tn(l);
        break;
      default:
        Tn(l);
    }
  }
  function Lu(l) {
    var t = l.deletions;
    if ((l.flags & 16) !== 0) {
      if (t !== null)
        for (var a = 0; a < t.length; a++) {
          var e = t[a];
          Gl = e, xd(
            e,
            l
          );
        }
      Ed(l);
    }
    for (l = l.child; l !== null; ) {
      switch (t = l, t.tag) {
        case 0:
        case 11:
        case 15:
          pa(8, t, t.return), Lu(t);
          break;
        case 22:
          a = t.stateNode, a._visibility & 2 && (a._visibility &= -3, Lu(t));
          break;
        default:
          Lu(t);
      }
      l = l.sibling;
    }
  }
  function xd(l, t) {
    for (; Gl !== null; ) {
      var a = Gl;
      switch (a.tag) {
        case 0:
        case 11:
        case 15:
          pa(8, a, t);
          break;
        case 23:
        case 22:
          if (a.memoizedState !== null && a.memoizedState.cachePool !== null) {
            var e = a.memoizedState.cachePool.pool;
            e != null && e.refCount++;
          }
          break;
        case 24:
          cn(a.memoizedState.cache);
      }
      if (e = a.child, e !== null) e.return = a, Gl = e;
      else
        l: for (a = l; Gl !== null; ) {
          e = Gl;
          var n = e.sibling, u = e.return;
          if (md(e), e === a) {
            Gl = null;
            break l;
          }
          if (n !== null) {
            n.return = u, Gl = n;
            break l;
          }
          Gl = u;
        }
    }
  }
  var zm = {
    getCacheForType: function(l) {
      var t = wl(Rl), a = t.data.get(l);
      return a === void 0 && (a = l(), t.data.set(l, a)), a;
    },
    cacheSignal: function() {
      return wl(Rl).controller.signal;
    }
  }, Nm = typeof WeakMap == "function" ? WeakMap : Map, il = 0, pl = null, W = null, F = 0, ol = 0, pt = null, ga = !1, Ue = !1, Zc = !1, aa = 0, Nl = 0, ba = 0, $a = 0, Vc = 0, gt = 0, Me = 0, zn = null, st = null, Kc = !1, Bu = 0, Td = 0, Yu = 1 / 0, qu = null, Sa = null, Bl = 0, Ea = null, De = null, ea = 0, wc = 0, Jc = null, zd = null, Nn = 0, kc = null;
  function bt() {
    return (il & 2) !== 0 && F !== 0 ? F & -F : b.T !== null ? lf() : Gf();
  }
  function Nd() {
    if (gt === 0)
      if ((F & 536870912) === 0 || P) {
        var l = Jn;
        Jn <<= 1, (Jn & 3932160) === 0 && (Jn = 262144), gt = l;
      } else gt = 536870912;
    return l = yt.current, l !== null && (l.flags |= 32), gt;
  }
  function ot(l, t, a) {
    (l === pl && (ol === 2 || ol === 9) || l.cancelPendingCommit !== null) && (Re(l, 0), Aa(
      l,
      F,
      gt,
      !1
    )), we(l, a), ((il & 2) === 0 || l !== pl) && (l === pl && ((il & 2) === 0 && ($a |= a), Nl === 4 && Aa(
      l,
      F,
      gt,
      !1
    )), qt(l));
  }
  function _d(l, t, a) {
    if ((il & 6) !== 0) throw Error(o(327));
    var e = !a && (t & 127) === 0 && (t & l.expiredLanes) === 0 || Ke(l, t), n = e ? Um(l, t) : $c(l, t, !0), u = e;
    do {
      if (n === 0) {
        Ue && !e && Aa(l, t, 0, !1);
        break;
      } else {
        if (a = l.current.alternate, u && !_m(a)) {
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
              n = zn;
              var s = c.current.memoizedState.isDehydrated;
              if (s && (Re(c, i).flags |= 256), i = $c(
                c,
                i,
                !1
              ), i !== 2) {
                if (Zc && !s) {
                  c.errorRecoveryDisabledLanes |= u, $a |= u, n = 4;
                  break l;
                }
                u = st, st = n, u !== null && (st === null ? st = u : st.push.apply(
                  st,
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
                gt,
                !ga
              );
              break l;
            case 2:
              st = null;
              break;
            case 3:
            case 5:
              break;
            default:
              throw Error(o(329));
          }
          if ((t & 62914560) === t && (n = Bu + 300 - Pl(), 10 < n)) {
            if (Aa(
              e,
              t,
              gt,
              !ga
            ), Wn(e, 0, !0) !== 0) break l;
            ea = t, e.timeoutHandle = nr(
              Od.bind(
                null,
                e,
                a,
                st,
                qu,
                Kc,
                t,
                gt,
                $a,
                Me,
                ga,
                u,
                "Throttled",
                -0,
                0
              ),
              n
            );
            break l;
          }
          Od(
            e,
            a,
            st,
            qu,
            Kc,
            t,
            gt,
            $a,
            Me,
            ga,
            u,
            null,
            -0,
            0
          );
        }
      }
      break;
    } while (!0);
    qt(l);
  }
  function Od(l, t, a, e, n, u, i, c, s, v, A, z, p, S) {
    if (l.timeoutHandle = -1, z = t.subtreeFlags, z & 8192 || (z & 16785408) === 16785408) {
      z = {
        stylesheets: null,
        count: 0,
        imgCount: 0,
        imgBytes: 0,
        suspenseyImages: [],
        waitingForImages: !0,
        waitingForViewTransition: !1,
        unsuspend: Qt
      }, Sd(
        t,
        u,
        z
      );
      var M = (u & 62914560) === u ? Bu - Pl() : (u & 4194048) === u ? Td - Pl() : 0;
      if (M = dh(
        z,
        M
      ), M !== null) {
        ea = u, l.cancelPendingCommit = M(
          Ld.bind(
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
            A,
            z,
            null,
            p,
            S
          )
        ), Aa(l, u, i, !v);
        return;
      }
    }
    Ld(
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
  function _m(l) {
    for (var t = l; ; ) {
      var a = t.tag;
      if ((a === 0 || a === 11 || a === 15) && t.flags & 16384 && (a = t.updateQueue, a !== null && (a = a.stores, a !== null)))
        for (var e = 0; e < a.length; e++) {
          var n = a[e], u = n.getSnapshot;
          n = n.value;
          try {
            if (!mt(u(), n)) return !1;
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
    t &= ~Vc, t &= ~$a, l.suspendedLanes |= t, l.pingedLanes &= ~t, e && (l.warmLanes |= t), e = l.expirationTimes;
    for (var n = t; 0 < n; ) {
      var u = 31 - rt(n), i = 1 << u;
      e[u] = -1, n &= ~i;
    }
    a !== 0 && Bf(l, a, t);
  }
  function Gu() {
    return (il & 6) === 0 ? (_n(0), !1) : !0;
  }
  function Wc() {
    if (W !== null) {
      if (ol === 0)
        var l = W.return;
      else
        l = W, wt = Xa = null, dc(l), Ae = null, sn = 0, l = W;
      for (; l !== null; )
        ud(l.alternate, l), l = l.return;
      W = null;
    }
  }
  function Re(l, t) {
    var a = l.timeoutHandle;
    a !== -1 && (l.timeoutHandle = -1, Jm(a)), a = l.cancelPendingCommit, a !== null && (l.cancelPendingCommit = null, a()), ea = 0, Wc(), pl = l, W = a = Vt(l.current, null), F = t, ol = 0, pt = null, ga = !1, Ue = Ke(l, t), Zc = !1, Me = gt = Vc = $a = ba = Nl = 0, st = zn = null, Kc = !1, (t & 8) !== 0 && (t |= t & 32);
    var e = l.entangledLanes;
    if (e !== 0)
      for (l = l.entanglements, e &= t; 0 < e; ) {
        var n = 31 - rt(e), u = 1 << n;
        t |= l[n], e &= ~u;
      }
    return aa = t, cu(), a;
  }
  function Ud(l, t) {
    K = null, b.H = pn, t === Ee || t === yu ? (t = Vs(), ol = 3) : t === Pi ? (t = Vs(), ol = 4) : ol = t === _c ? 8 : t !== null && typeof t == "object" && typeof t.then == "function" ? 6 : 1, pt = t, W === null && (Nl = 1, Uu(
      l,
      Tt(t, l.current)
    ));
  }
  function Md() {
    var l = yt.current;
    return l === null ? !0 : (F & 4194048) === F ? Ot === null : (F & 62914560) === F || (F & 536870912) !== 0 ? l === Ot : !1;
  }
  function Dd() {
    var l = b.H;
    return b.H = pn, l === null ? pn : l;
  }
  function Rd() {
    var l = b.A;
    return b.A = zm, l;
  }
  function Xu() {
    Nl = 4, ga || (F & 4194048) !== F && yt.current !== null || (Ue = !0), (ba & 134217727) === 0 && ($a & 134217727) === 0 || pl === null || Aa(
      pl,
      F,
      gt,
      !1
    );
  }
  function $c(l, t, a) {
    var e = il;
    il |= 2;
    var n = Dd(), u = Rd();
    (pl !== l || F !== t) && (qu = null, Re(l, t)), t = !1;
    var i = Nl;
    l: do
      try {
        if (ol !== 0 && W !== null) {
          var c = W, s = pt;
          switch (ol) {
            case 8:
              Wc(), i = 6;
              break l;
            case 3:
            case 2:
            case 9:
            case 6:
              yt.current === null && (t = !0);
              var v = ol;
              if (ol = 0, pt = null, Ce(l, c, s, v), a && Ue) {
                i = 0;
                break l;
              }
              break;
            default:
              v = ol, ol = 0, pt = null, Ce(l, c, s, v);
          }
        }
        Om(), i = Nl;
        break;
      } catch (A) {
        Ud(l, A);
      }
    while (!0);
    return t && l.shellSuspendCounter++, wt = Xa = null, il = e, b.H = n, b.A = u, W === null && (pl = null, F = 0, cu()), i;
  }
  function Om() {
    for (; W !== null; ) Cd(W);
  }
  function Um(l, t) {
    var a = il;
    il |= 2;
    var e = Dd(), n = Rd();
    pl !== l || F !== t ? (qu = null, Yu = Pl() + 500, Re(l, t)) : Ue = Ke(
      l,
      t
    );
    l: do
      try {
        if (ol !== 0 && W !== null) {
          t = W;
          var u = pt;
          t: switch (ol) {
            case 1:
              ol = 0, pt = null, Ce(l, t, u, 1);
              break;
            case 2:
            case 9:
              if (Qs(u)) {
                ol = 0, pt = null, jd(t);
                break;
              }
              t = function() {
                ol !== 2 && ol !== 9 || pl !== l || (ol = 7), qt(l);
              }, u.then(t, t);
              break l;
            case 3:
              ol = 7;
              break l;
            case 4:
              ol = 5;
              break l;
            case 7:
              Qs(u) ? (ol = 0, pt = null, jd(t)) : (ol = 0, pt = null, Ce(l, t, u, 7));
              break;
            case 5:
              var i = null;
              switch (W.tag) {
                case 26:
                  i = W.memoizedState;
                case 5:
                case 27:
                  var c = W;
                  if (i ? br(i) : c.stateNode.complete) {
                    ol = 0, pt = null;
                    var s = c.sibling;
                    if (s !== null) W = s;
                    else {
                      var v = c.return;
                      v !== null ? (W = v, Qu(v)) : W = null;
                    }
                    break t;
                  }
              }
              ol = 0, pt = null, Ce(l, t, u, 5);
              break;
            case 6:
              ol = 0, pt = null, Ce(l, t, u, 6);
              break;
            case 8:
              Wc(), Nl = 6;
              break l;
            default:
              throw Error(o(462));
          }
        }
        Mm();
        break;
      } catch (A) {
        Ud(l, A);
      }
    while (!0);
    return wt = Xa = null, b.H = e, b.A = n, il = a, W !== null ? 0 : (pl = null, F = 0, cu(), Nl);
  }
  function Mm() {
    for (; W !== null && !G(); )
      Cd(W);
  }
  function Cd(l) {
    var t = ed(l.alternate, l, aa);
    l.memoizedProps = l.pendingProps, t === null ? Qu(l) : W = t;
  }
  function jd(l) {
    var t = l, a = t.alternate;
    switch (t.tag) {
      case 15:
      case 0:
        t = Fo(
          a,
          t,
          t.pendingProps,
          t.type,
          void 0,
          F
        );
        break;
      case 11:
        t = Fo(
          a,
          t,
          t.pendingProps,
          t.type.render,
          t.ref,
          F
        );
        break;
      case 5:
        dc(t);
      default:
        ud(a, t), t = W = Ds(t, aa), t = ed(a, t, aa);
    }
    l.memoizedProps = l.pendingProps, t === null ? Qu(l) : W = t;
  }
  function Ce(l, t, a, e) {
    wt = Xa = null, dc(t), Ae = null, sn = 0;
    var n = t.return;
    try {
      if (gm(
        l,
        n,
        t,
        a,
        F
      )) {
        Nl = 1, Uu(
          l,
          Tt(a, l.current)
        ), W = null;
        return;
      }
    } catch (u) {
      if (n !== null) throw W = n, u;
      Nl = 1, Uu(
        l,
        Tt(a, l.current)
      ), W = null;
      return;
    }
    t.flags & 32768 ? (P || e === 1 ? l = !0 : Ue || (F & 536870912) !== 0 ? l = !1 : (ga = l = !0, (e === 2 || e === 9 || e === 3 || e === 6) && (e = yt.current, e !== null && e.tag === 13 && (e.flags |= 16384))), Hd(t, l)) : Qu(t);
  }
  function Qu(l) {
    var t = l;
    do {
      if ((t.flags & 32768) !== 0) {
        Hd(
          t,
          ga
        );
        return;
      }
      l = t.return;
      var a = Em(
        t.alternate,
        t,
        aa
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
    Nl === 0 && (Nl = 5);
  }
  function Hd(l, t) {
    do {
      var a = Am(l.alternate, l);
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
    Nl = 6, W = null;
  }
  function Ld(l, t, a, e, n, u, i, c, s) {
    l.cancelPendingCommit = null;
    do
      Zu();
    while (Bl !== 0);
    if ((il & 6) !== 0) throw Error(o(327));
    if (t !== null) {
      if (t === l.current) throw Error(o(177));
      if (u = t.lanes | t.childLanes, u |= Yi, s0(
        l,
        a,
        u,
        i,
        c,
        s
      ), l === pl && (W = pl = null, F = 0), De = t, Ea = l, ea = a, wc = u, Jc = n, zd = e, (t.subtreeFlags & 10256) !== 0 || (t.flags & 10256) !== 0 ? (l.callbackNode = null, l.callbackPriority = 0, jm(Kn, function() {
        return Xd(), null;
      })) : (l.callbackNode = null, l.callbackPriority = 0), e = (t.flags & 13878) !== 0, (t.subtreeFlags & 13878) !== 0 || e) {
        e = b.T, b.T = null, n = _.p, _.p = 2, i = il, il |= 4;
        try {
          xm(l, t, a);
        } finally {
          il = i, _.p = n, b.T = e;
        }
      }
      Bl = 1, Bd(), Yd(), qd();
    }
  }
  function Bd() {
    if (Bl === 1) {
      Bl = 0;
      var l = Ea, t = De, a = (t.flags & 13878) !== 0;
      if ((t.subtreeFlags & 13878) !== 0 || a) {
        a = b.T, b.T = null;
        var e = _.p;
        _.p = 2;
        var n = il;
        il |= 4;
        try {
          pd(t, l);
          var u = sf, i = As(l.containerInfo), c = u.focusedElem, s = u.selectionRange;
          if (i !== c && c && c.ownerDocument && Es(
            c.ownerDocument.documentElement,
            c
          )) {
            if (s !== null && Ci(c)) {
              var v = s.start, A = s.end;
              if (A === void 0 && (A = v), "selectionStart" in c)
                c.selectionStart = v, c.selectionEnd = Math.min(
                  A,
                  c.value.length
                );
              else {
                var z = c.ownerDocument || document, p = z && z.defaultView || window;
                if (p.getSelection) {
                  var S = p.getSelection(), M = c.textContent.length, q = Math.min(s.start, M), vl = s.end === void 0 ? q : Math.min(s.end, M);
                  !S.extend && q > vl && (i = vl, vl = q, q = i);
                  var h = Ss(
                    c,
                    q
                  ), d = Ss(
                    c,
                    vl
                  );
                  if (h && d && (S.rangeCount !== 1 || S.anchorNode !== h.node || S.anchorOffset !== h.offset || S.focusNode !== d.node || S.focusOffset !== d.offset)) {
                    var y = z.createRange();
                    y.setStart(h.node, h.offset), S.removeAllRanges(), q > vl ? (S.addRange(y), S.extend(d.node, d.offset)) : (y.setEnd(d.node, d.offset), S.addRange(y));
                  }
                }
              }
            }
            for (z = [], S = c; S = S.parentNode; )
              S.nodeType === 1 && z.push({
                element: S,
                left: S.scrollLeft,
                top: S.scrollTop
              });
            for (typeof c.focus == "function" && c.focus(), c = 0; c < z.length; c++) {
              var x = z[c];
              x.element.scrollLeft = x.left, x.element.scrollTop = x.top;
            }
          }
          ti = !!ff, sf = ff = null;
        } finally {
          il = n, _.p = e, b.T = a;
        }
      }
      l.current = t, Bl = 2;
    }
  }
  function Yd() {
    if (Bl === 2) {
      Bl = 0;
      var l = Ea, t = De, a = (t.flags & 8772) !== 0;
      if ((t.subtreeFlags & 8772) !== 0 || a) {
        a = b.T, b.T = null;
        var e = _.p;
        _.p = 2;
        var n = il;
        il |= 4;
        try {
          rd(l, t.alternate, t);
        } finally {
          il = n, _.p = e, b.T = a;
        }
      }
      Bl = 3;
    }
  }
  function qd() {
    if (Bl === 4 || Bl === 3) {
      Bl = 0, Ze();
      var l = Ea, t = De, a = ea, e = zd;
      (t.subtreeFlags & 10256) !== 0 || (t.flags & 10256) !== 0 ? Bl = 5 : (Bl = 0, De = Ea = null, Gd(l, l.pendingLanes));
      var n = l.pendingLanes;
      if (n === 0 && (Sa = null), hi(a), t = t.stateNode, dt && typeof dt.onCommitFiberRoot == "function")
        try {
          dt.onCommitFiberRoot(
            Ve,
            t,
            void 0,
            (t.current.flags & 128) === 128
          );
        } catch {
        }
      if (e !== null) {
        t = b.T, n = _.p, _.p = 2, b.T = null;
        try {
          for (var u = l.onRecoverableError, i = 0; i < e.length; i++) {
            var c = e[i];
            u(c.value, {
              componentStack: c.stack
            });
          }
        } finally {
          b.T = t, _.p = n;
        }
      }
      (ea & 3) !== 0 && Zu(), qt(l), n = l.pendingLanes, (a & 261930) !== 0 && (n & 42) !== 0 ? l === kc ? Nn++ : (Nn = 0, kc = l) : Nn = 0, _n(0);
    }
  }
  function Gd(l, t) {
    (l.pooledCacheLanes &= t) === 0 && (t = l.pooledCache, t != null && (l.pooledCache = null, cn(t)));
  }
  function Zu() {
    return Bd(), Yd(), qd(), Xd();
  }
  function Xd() {
    if (Bl !== 5) return !1;
    var l = Ea, t = wc;
    wc = 0;
    var a = hi(ea), e = b.T, n = _.p;
    try {
      _.p = 32 > a ? 32 : a, b.T = null, a = Jc, Jc = null;
      var u = Ea, i = ea;
      if (Bl = 0, De = Ea = null, ea = 0, (il & 6) !== 0) throw Error(o(331));
      var c = il;
      if (il |= 4, Ad(u.current), bd(
        u,
        u.current,
        i,
        a
      ), il = c, _n(0, !1), dt && typeof dt.onPostCommitFiberRoot == "function")
        try {
          dt.onPostCommitFiberRoot(Ve, u);
        } catch {
        }
      return !0;
    } finally {
      _.p = n, b.T = e, Gd(l, t);
    }
  }
  function Qd(l, t, a) {
    t = Tt(a, t), t = Nc(l.stateNode, t, 2), l = ha(l, t, 2), l !== null && (we(l, 2), qt(l));
  }
  function dl(l, t, a) {
    if (l.tag === 3)
      Qd(l, l, a);
    else
      for (; t !== null; ) {
        if (t.tag === 3) {
          Qd(
            t,
            l,
            a
          );
          break;
        } else if (t.tag === 1) {
          var e = t.stateNode;
          if (typeof t.type.getDerivedStateFromError == "function" || typeof e.componentDidCatch == "function" && (Sa === null || !Sa.has(e))) {
            l = Tt(a, l), a = Zo(2), e = ha(t, a, 2), e !== null && (Vo(
              a,
              e,
              t,
              l
            ), we(e, 2), qt(e));
            break;
          }
        }
        t = t.return;
      }
  }
  function Fc(l, t, a) {
    var e = l.pingCache;
    if (e === null) {
      e = l.pingCache = new Nm();
      var n = /* @__PURE__ */ new Set();
      e.set(t, n);
    } else
      n = e.get(t), n === void 0 && (n = /* @__PURE__ */ new Set(), e.set(t, n));
    n.has(a) || (Zc = !0, n.add(a), l = Dm.bind(null, l, t, a), t.then(l, l));
  }
  function Dm(l, t, a) {
    var e = l.pingCache;
    e !== null && e.delete(t), l.pingedLanes |= l.suspendedLanes & a, l.warmLanes &= ~a, pl === l && (F & a) === a && (Nl === 4 || Nl === 3 && (F & 62914560) === F && 300 > Pl() - Bu ? (il & 2) === 0 && Re(l, 0) : Vc |= a, Me === F && (Me = 0)), qt(l);
  }
  function Zd(l, t) {
    t === 0 && (t = Lf()), l = Ya(l, t), l !== null && (we(l, t), qt(l));
  }
  function Rm(l) {
    var t = l.memoizedState, a = 0;
    t !== null && (a = t.retryLane), Zd(l, a);
  }
  function Cm(l, t) {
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
    e !== null && e.delete(t), Zd(l, a);
  }
  function jm(l, t) {
    return Qe(l, t);
  }
  var Vu = null, je = null, Ic = !1, Ku = !1, Pc = !1, xa = 0;
  function qt(l) {
    l !== je && l.next === null && (je === null ? Vu = je = l : je = je.next = l), Ku = !0, Ic || (Ic = !0, Lm());
  }
  function _n(l, t) {
    if (!Pc && Ku) {
      Pc = !0;
      do
        for (var a = !1, e = Vu; e !== null; ) {
          if (l !== 0) {
            var n = e.pendingLanes;
            if (n === 0) var u = 0;
            else {
              var i = e.suspendedLanes, c = e.pingedLanes;
              u = (1 << 31 - rt(42 | l) + 1) - 1, u &= n & ~(i & ~c), u = u & 201326741 ? u & 201326741 | 1 : u ? u | 2 : 0;
            }
            u !== 0 && (a = !0, Jd(e, u));
          } else
            u = F, u = Wn(
              e,
              e === pl ? u : 0,
              e.cancelPendingCommit !== null || e.timeoutHandle !== -1
            ), (u & 3) === 0 || Ke(e, u) || (a = !0, Jd(e, u));
          e = e.next;
        }
      while (a);
      Pc = !1;
    }
  }
  function Hm() {
    Vd();
  }
  function Vd() {
    Ku = Ic = !1;
    var l = 0;
    xa !== 0 && wm() && (l = xa);
    for (var t = Pl(), a = null, e = Vu; e !== null; ) {
      var n = e.next, u = Kd(e, t);
      u === 0 ? (e.next = null, a === null ? Vu = n : a.next = n, n === null && (je = a)) : (a = e, (l !== 0 || (u & 3) !== 0) && (Ku = !0)), e = n;
    }
    Bl !== 0 && Bl !== 5 || _n(l), xa !== 0 && (xa = 0);
  }
  function Kd(l, t) {
    for (var a = l.suspendedLanes, e = l.pingedLanes, n = l.expirationTimes, u = l.pendingLanes & -62914561; 0 < u; ) {
      var i = 31 - rt(u), c = 1 << i, s = n[i];
      s === -1 ? ((c & a) === 0 || (c & e) !== 0) && (n[i] = f0(c, t)) : s <= t && (l.expiredLanes |= c), u &= ~c;
    }
    if (t = pl, a = F, a = Wn(
      l,
      l === t ? a : 0,
      l.cancelPendingCommit !== null || l.timeoutHandle !== -1
    ), e = l.callbackNode, a === 0 || l === t && (ol === 2 || ol === 9) || l.cancelPendingCommit !== null)
      return e !== null && e !== null && Ra(e), l.callbackNode = null, l.callbackPriority = 0;
    if ((a & 3) === 0 || Ke(l, a)) {
      if (t = a & -a, t === l.callbackPriority) return t;
      switch (e !== null && Ra(e), hi(a)) {
        case 2:
        case 8:
          a = jf;
          break;
        case 32:
          a = Kn;
          break;
        case 268435456:
          a = Hf;
          break;
        default:
          a = Kn;
      }
      return e = wd.bind(null, l), a = Qe(a, e), l.callbackPriority = t, l.callbackNode = a, t;
    }
    return e !== null && e !== null && Ra(e), l.callbackPriority = 2, l.callbackNode = null, 2;
  }
  function wd(l, t) {
    if (Bl !== 0 && Bl !== 5)
      return l.callbackNode = null, l.callbackPriority = 0, null;
    var a = l.callbackNode;
    if (Zu() && l.callbackNode !== a)
      return null;
    var e = F;
    return e = Wn(
      l,
      l === pl ? e : 0,
      l.cancelPendingCommit !== null || l.timeoutHandle !== -1
    ), e === 0 ? null : (_d(l, e, t), Kd(l, Pl()), l.callbackNode != null && l.callbackNode === a ? wd.bind(null, l) : null);
  }
  function Jd(l, t) {
    if (Zu()) return null;
    _d(l, t, !0);
  }
  function Lm() {
    km(function() {
      (il & 6) !== 0 ? Qe(
        Vn,
        Hm
      ) : Vd();
    });
  }
  function lf() {
    if (xa === 0) {
      var l = be;
      l === 0 && (l = wn, wn <<= 1, (wn & 261888) === 0 && (wn = 256)), xa = l;
    }
    return xa;
  }
  function kd(l) {
    return l == null || typeof l == "symbol" || typeof l == "boolean" ? null : typeof l == "function" ? l : Pn("" + l);
  }
  function Wd(l, t) {
    var a = t.ownerDocument.createElement("input");
    return a.name = t.name, a.value = t.value, l.id && a.setAttribute("form", l.id), t.parentNode.insertBefore(a, t), l = new FormData(l), a.parentNode.removeChild(a), l;
  }
  function Bm(l, t, a, e, n) {
    if (t === "submit" && a && a.stateNode === n) {
      var u = kd(
        (n[nt] || null).action
      ), i = e.submitter;
      i && (t = (t = i[nt] || null) ? kd(t.formAction) : i.getAttribute("formAction"), t !== null && (u = t, i = null));
      var c = new eu(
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
                if (xa !== 0) {
                  var s = i ? Wd(n, i) : new FormData(n);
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
                typeof u == "function" && (c.preventDefault(), s = i ? Wd(n, i) : new FormData(n), Sc(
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
  for (var tf = 0; tf < Bi.length; tf++) {
    var af = Bi[tf], Ym = af.toLowerCase(), qm = af[0].toUpperCase() + af.slice(1);
    Ct(
      Ym,
      "on" + qm
    );
  }
  Ct(zs, "onAnimationEnd"), Ct(Ns, "onAnimationIteration"), Ct(_s, "onAnimationStart"), Ct("dblclick", "onDoubleClick"), Ct("focusin", "onFocus"), Ct("focusout", "onBlur"), Ct(tm, "onTransitionRun"), Ct(am, "onTransitionStart"), Ct(em, "onTransitionCancel"), Ct(Os, "onTransitionEnd"), ue("onMouseEnter", ["mouseout", "mouseover"]), ue("onMouseLeave", ["mouseout", "mouseover"]), ue("onPointerEnter", ["pointerout", "pointerover"]), ue("onPointerLeave", ["pointerout", "pointerover"]), ja(
    "onChange",
    "change click focusin focusout input keydown keyup selectionchange".split(" ")
  ), ja(
    "onSelect",
    "focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(
      " "
    )
  ), ja("onBeforeInput", [
    "compositionend",
    "keypress",
    "textInput",
    "paste"
  ]), ja(
    "onCompositionEnd",
    "compositionend focusout keydown keypress keyup mousedown".split(" ")
  ), ja(
    "onCompositionStart",
    "compositionstart focusout keydown keypress keyup mousedown".split(" ")
  ), ja(
    "onCompositionUpdate",
    "compositionupdate focusout keydown keypress keyup mousedown".split(" ")
  );
  var On = "abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(
    " "
  ), Gm = new Set(
    "beforetoggle cancel close invalid load scroll scrollend toggle".split(" ").concat(On)
  );
  function $d(l, t) {
    t = (t & 4) !== 0;
    for (var a = 0; a < l.length; a++) {
      var e = l[a], n = e.event;
      e = e.listeners;
      l: {
        var u = void 0;
        if (t)
          for (var i = e.length - 1; 0 <= i; i--) {
            var c = e[i], s = c.instance, v = c.currentTarget;
            if (c = c.listener, s !== u && n.isPropagationStopped())
              break l;
            u = c, n.currentTarget = v;
            try {
              u(n);
            } catch (A) {
              iu(A);
            }
            n.currentTarget = null, u = s;
          }
        else
          for (i = 0; i < e.length; i++) {
            if (c = e[i], s = c.instance, v = c.currentTarget, c = c.listener, s !== u && n.isPropagationStopped())
              break l;
            u = c, n.currentTarget = v;
            try {
              u(n);
            } catch (A) {
              iu(A);
            }
            n.currentTarget = null, u = s;
          }
      }
    }
  }
  function $(l, t) {
    var a = t[yi];
    a === void 0 && (a = t[yi] = /* @__PURE__ */ new Set());
    var e = l + "__bubble";
    a.has(e) || (Fd(t, l, 2, !1), a.add(e));
  }
  function ef(l, t, a) {
    var e = 0;
    t && (e |= 4), Fd(
      a,
      l,
      e,
      t
    );
  }
  var wu = "_reactListening" + Math.random().toString(36).slice(2);
  function nf(l) {
    if (!l[wu]) {
      l[wu] = !0, Zf.forEach(function(a) {
        a !== "selectionchange" && (Gm.has(a) || ef(a, !1, l), ef(a, !0, l));
      });
      var t = l.nodeType === 9 ? l : l.ownerDocument;
      t === null || t[wu] || (t[wu] = !0, ef("selectionchange", !1, t));
    }
  }
  function Fd(l, t, a, e) {
    switch (Nr(t)) {
      case 2:
        var n = hh;
        break;
      case 8:
        n = yh;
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
    ts(function() {
      var v = u, A = Ai(a), z = [];
      l: {
        var p = Us.get(l);
        if (p !== void 0) {
          var S = eu, M = l;
          switch (l) {
            case "keypress":
              if (tu(a) === 0) break l;
            case "keydown":
            case "keyup":
              S = C0;
              break;
            case "focusin":
              M = "focus", S = Oi;
              break;
            case "focusout":
              M = "blur", S = Oi;
              break;
            case "beforeblur":
            case "afterblur":
              S = Oi;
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
              S = ns;
              break;
            case "drag":
            case "dragend":
            case "dragenter":
            case "dragexit":
            case "dragleave":
            case "dragover":
            case "dragstart":
            case "drop":
              S = E0;
              break;
            case "touchcancel":
            case "touchend":
            case "touchmove":
            case "touchstart":
              S = L0;
              break;
            case zs:
            case Ns:
            case _s:
              S = T0;
              break;
            case Os:
              S = Y0;
              break;
            case "scroll":
            case "scrollend":
              S = b0;
              break;
            case "wheel":
              S = G0;
              break;
            case "copy":
            case "cut":
            case "paste":
              S = N0;
              break;
            case "gotpointercapture":
            case "lostpointercapture":
            case "pointercancel":
            case "pointerdown":
            case "pointermove":
            case "pointerout":
            case "pointerover":
            case "pointerup":
              S = is;
              break;
            case "toggle":
            case "beforetoggle":
              S = Q0;
          }
          var q = (t & 4) !== 0, vl = !q && (l === "scroll" || l === "scrollend"), h = q ? p !== null ? p + "Capture" : null : p;
          q = [];
          for (var d = v, y; d !== null; ) {
            var x = d;
            if (y = x.stateNode, x = x.tag, x !== 5 && x !== 26 && x !== 27 || y === null || h === null || (x = We(d, h), x != null && q.push(
              Un(d, x, y)
            )), vl) break;
            d = d.return;
          }
          0 < q.length && (p = new S(
            p,
            M,
            null,
            a,
            A
          ), z.push({ event: p, listeners: q }));
        }
      }
      if ((t & 7) === 0) {
        l: {
          if (p = l === "mouseover" || l === "pointerover", S = l === "mouseout" || l === "pointerout", p && a !== Ei && (M = a.relatedTarget || a.fromElement) && (ae(M) || M[te]))
            break l;
          if ((S || p) && (p = A.window === A ? A : (p = A.ownerDocument) ? p.defaultView || p.parentWindow : window, S ? (M = a.relatedTarget || a.toElement, S = v, M = M ? ae(M) : null, M !== null && (vl = B(M), q = M.tag, M !== vl || q !== 5 && q !== 27 && q !== 6) && (M = null)) : (S = null, M = v), S !== M)) {
            if (q = ns, x = "onMouseLeave", h = "onMouseEnter", d = "mouse", (l === "pointerout" || l === "pointerover") && (q = is, x = "onPointerLeave", h = "onPointerEnter", d = "pointer"), vl = S == null ? p : ke(S), y = M == null ? p : ke(M), p = new q(
              x,
              d + "leave",
              S,
              a,
              A
            ), p.target = vl, p.relatedTarget = y, x = null, ae(A) === v && (q = new q(
              h,
              d + "enter",
              M,
              a,
              A
            ), q.target = y, q.relatedTarget = vl, x = q), vl = x, S && M)
              t: {
                for (q = Xm, h = S, d = M, y = 0, x = h; x; x = q(x))
                  y++;
                x = 0;
                for (var L = d; L; L = q(L))
                  x++;
                for (; 0 < y - x; )
                  h = q(h), y--;
                for (; 0 < x - y; )
                  d = q(d), x--;
                for (; y--; ) {
                  if (h === d || d !== null && h === d.alternate) {
                    q = h;
                    break t;
                  }
                  h = q(h), d = q(d);
                }
                q = null;
              }
            else q = null;
            S !== null && Id(
              z,
              p,
              S,
              q,
              !1
            ), M !== null && vl !== null && Id(
              z,
              vl,
              M,
              q,
              !0
            );
          }
        }
        l: {
          if (p = v ? ke(v) : window, S = p.nodeName && p.nodeName.toLowerCase(), S === "select" || S === "input" && p.type === "file")
            var el = hs;
          else if (rs(p))
            if (ys)
              el = I0;
            else {
              el = $0;
              var C = W0;
            }
          else
            S = p.nodeName, !S || S.toLowerCase() !== "input" || p.type !== "checkbox" && p.type !== "radio" ? v && Si(v.elementType) && (el = hs) : el = F0;
          if (el && (el = el(l, v))) {
            ms(
              z,
              el,
              a,
              A
            );
            break l;
          }
          C && C(l, p, v), l === "focusout" && v && p.type === "number" && v.memoizedProps.value != null && bi(p, "number", p.value);
        }
        switch (C = v ? ke(v) : window, l) {
          case "focusin":
            (rs(C) || C.contentEditable === "true") && (de = C, ji = v, en = null);
            break;
          case "focusout":
            en = ji = de = null;
            break;
          case "mousedown":
            Hi = !0;
            break;
          case "contextmenu":
          case "mouseup":
          case "dragend":
            Hi = !1, xs(z, a, A);
            break;
          case "selectionchange":
            if (lm) break;
          case "keydown":
          case "keyup":
            xs(z, a, A);
        }
        var J;
        if (Mi)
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
          oe ? os(l, a) && (I = "onCompositionEnd") : l === "keydown" && a.keyCode === 229 && (I = "onCompositionStart");
        I && (cs && a.locale !== "ko" && (oe || I !== "onCompositionStart" ? I === "onCompositionEnd" && oe && (J = as()) : (ca = A, zi = "value" in ca ? ca.value : ca.textContent, oe = !0)), C = Ju(v, I), 0 < C.length && (I = new us(
          I,
          l,
          null,
          a,
          A
        ), z.push({ event: I, listeners: C }), J ? I.data = J : (J = ds(a), J !== null && (I.data = J)))), (J = V0 ? K0(l, a) : w0(l, a)) && (I = Ju(v, "onBeforeInput"), 0 < I.length && (C = new us(
          "onBeforeInput",
          "beforeinput",
          null,
          a,
          A
        ), z.push({
          event: C,
          listeners: I
        }), C.data = J)), Bm(
          z,
          l,
          v,
          a,
          A
        );
      }
      $d(z, t);
    });
  }
  function Un(l, t, a) {
    return {
      instance: l,
      listener: t,
      currentTarget: a
    };
  }
  function Ju(l, t) {
    for (var a = t + "Capture", e = []; l !== null; ) {
      var n = l, u = n.stateNode;
      if (n = n.tag, n !== 5 && n !== 26 && n !== 27 || u === null || (n = We(l, a), n != null && e.unshift(
        Un(l, n, u)
      ), n = We(l, t), n != null && e.push(
        Un(l, n, u)
      )), l.tag === 3) return e;
      l = l.return;
    }
    return [];
  }
  function Xm(l) {
    if (l === null) return null;
    do
      l = l.return;
    while (l && l.tag !== 5 && l.tag !== 27);
    return l || null;
  }
  function Id(l, t, a, e, n) {
    for (var u = t._reactName, i = []; a !== null && a !== e; ) {
      var c = a, s = c.alternate, v = c.stateNode;
      if (c = c.tag, s !== null && s === e) break;
      c !== 5 && c !== 26 && c !== 27 || v === null || (s = v, n ? (v = We(a, u), v != null && i.unshift(
        Un(a, v, s)
      )) : n || (v = We(a, u), v != null && i.push(
        Un(a, v, s)
      ))), a = a.return;
    }
    i.length !== 0 && l.push({ event: t, listeners: i });
  }
  var Qm = /\r\n?/g, Zm = /\u0000|\uFFFD/g;
  function Pd(l) {
    return (typeof l == "string" ? l : "" + l).replace(Qm, `
`).replace(Zm, "");
  }
  function lr(l, t) {
    return t = Pd(t), Pd(l) === t;
  }
  function yl(l, t, a, e, n, u) {
    switch (a) {
      case "children":
        typeof e == "string" ? t === "body" || t === "textarea" && e === "" || ce(l, e) : (typeof e == "number" || typeof e == "bigint") && t !== "body" && ce(l, "" + e);
        break;
      case "className":
        Fn(l, "class", e);
        break;
      case "tabIndex":
        Fn(l, "tabindex", e);
        break;
      case "dir":
      case "role":
      case "viewBox":
      case "width":
      case "height":
        Fn(l, a, e);
        break;
      case "style":
        Pf(l, e, u);
        break;
      case "data":
        if (t !== "object") {
          Fn(l, "data", e);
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
        e = Pn("" + e), l.setAttribute(a, e);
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
        e = Pn("" + e), l.setAttribute(a, e);
        break;
      case "onClick":
        e != null && (l.onclick = Qt);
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
        a = Pn("" + e), l.setAttributeNS(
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
        $("beforetoggle", l), $("toggle", l), $n(l, "popover", e);
        break;
      case "xlinkActuate":
        Xt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:actuate",
          e
        );
        break;
      case "xlinkArcrole":
        Xt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:arcrole",
          e
        );
        break;
      case "xlinkRole":
        Xt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:role",
          e
        );
        break;
      case "xlinkShow":
        Xt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:show",
          e
        );
        break;
      case "xlinkTitle":
        Xt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:title",
          e
        );
        break;
      case "xlinkType":
        Xt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:type",
          e
        );
        break;
      case "xmlBase":
        Xt(
          l,
          "http://www.w3.org/XML/1998/namespace",
          "xml:base",
          e
        );
        break;
      case "xmlLang":
        Xt(
          l,
          "http://www.w3.org/XML/1998/namespace",
          "xml:lang",
          e
        );
        break;
      case "xmlSpace":
        Xt(
          l,
          "http://www.w3.org/XML/1998/namespace",
          "xml:space",
          e
        );
        break;
      case "is":
        $n(l, "is", e);
        break;
      case "innerText":
      case "textContent":
        break;
      default:
        (!(2 < a.length) || a[0] !== "o" && a[0] !== "O" || a[1] !== "n" && a[1] !== "N") && (a = p0.get(a) || a, $n(l, a, e));
    }
  }
  function cf(l, t, a, e, n, u) {
    switch (a) {
      case "style":
        Pf(l, e, u);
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
        e != null && (l.onclick = Qt);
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
        if (!Vf.hasOwnProperty(a))
          l: {
            if (a[0] === "o" && a[1] === "n" && (n = a.endsWith("Capture"), t = a.slice(2, n ? a.length - 7 : void 0), u = l[nt] || null, u = u != null ? u[a] : null, typeof u == "function" && l.removeEventListener(t, u, n), typeof e == "function")) {
              typeof u != "function" && u !== null && (a in l ? l[a] = null : l.hasAttribute(a) && l.removeAttribute(a)), l.addEventListener(t, e, n);
              break l;
            }
            a in l ? l[a] = e : e === !0 ? l.setAttribute(a, "") : $n(l, a, e);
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
        var c = u = i = n = null, s = null, v = null;
        for (e in a)
          if (a.hasOwnProperty(e)) {
            var A = a[e];
            if (A != null)
              switch (e) {
                case "name":
                  n = A;
                  break;
                case "type":
                  i = A;
                  break;
                case "checked":
                  s = A;
                  break;
                case "defaultChecked":
                  v = A;
                  break;
                case "value":
                  u = A;
                  break;
                case "defaultValue":
                  c = A;
                  break;
                case "children":
                case "dangerouslySetInnerHTML":
                  if (A != null)
                    throw Error(o(137, t));
                  break;
                default:
                  yl(l, t, e, A, a, null);
              }
          }
        Wf(
          l,
          u,
          c,
          s,
          v,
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
        Ff(l, e, n, u);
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
        for (e = 0; e < On.length; e++)
          $(On[e], l);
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
        for (v in a)
          if (a.hasOwnProperty(v) && (e = a[v], e != null))
            switch (v) {
              case "children":
              case "dangerouslySetInnerHTML":
                throw Error(o(137, t));
              default:
                yl(l, t, v, e, a, null);
            }
        return;
      default:
        if (Si(t)) {
          for (A in a)
            a.hasOwnProperty(A) && (e = a[A], e !== void 0 && cf(
              l,
              t,
              A,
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
  function Vm(l, t, a, e) {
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
        var n = null, u = null, i = null, c = null, s = null, v = null, A = null;
        for (S in a) {
          var z = a[S];
          if (a.hasOwnProperty(S) && z != null)
            switch (S) {
              case "checked":
                break;
              case "value":
                break;
              case "defaultValue":
                s = z;
              default:
                e.hasOwnProperty(S) || yl(l, t, S, null, e, z);
            }
        }
        for (var p in e) {
          var S = e[p];
          if (z = a[p], e.hasOwnProperty(p) && (S != null || z != null))
            switch (p) {
              case "type":
                u = S;
                break;
              case "name":
                n = S;
                break;
              case "checked":
                v = S;
                break;
              case "defaultChecked":
                A = S;
                break;
              case "value":
                i = S;
                break;
              case "defaultValue":
                c = S;
                break;
              case "children":
              case "dangerouslySetInnerHTML":
                if (S != null)
                  throw Error(o(137, t));
                break;
              default:
                S !== z && yl(
                  l,
                  t,
                  p,
                  S,
                  e,
                  z
                );
            }
        }
        gi(
          l,
          i,
          c,
          s,
          v,
          A,
          u,
          n
        );
        return;
      case "select":
        S = i = c = p = null;
        for (u in a)
          if (s = a[u], a.hasOwnProperty(u) && s != null)
            switch (u) {
              case "value":
                break;
              case "multiple":
                S = s;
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
        t = c, a = i, e = S, p != null ? ie(l, !!a, p, !1) : !!e != !!a && (t != null ? ie(l, !!a, t, !0) : ie(l, !!a, a ? [] : "", !1));
        return;
      case "textarea":
        S = p = null;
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
                S = n;
                break;
              case "children":
                break;
              case "dangerouslySetInnerHTML":
                if (n != null) throw Error(o(91));
                break;
              default:
                n !== u && yl(l, t, i, n, e, u);
            }
        $f(l, p, S);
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
          p = e[s], S = a[s], e.hasOwnProperty(s) && p !== S && (p != null || S != null) && (s === "selected" ? l.selected = p && typeof p != "function" && typeof p != "symbol" : yl(
            l,
            t,
            s,
            p,
            e,
            S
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
        for (var q in a)
          p = a[q], a.hasOwnProperty(q) && p != null && !e.hasOwnProperty(q) && yl(l, t, q, null, e, p);
        for (v in e)
          if (p = e[v], S = a[v], e.hasOwnProperty(v) && p !== S && (p != null || S != null))
            switch (v) {
              case "children":
              case "dangerouslySetInnerHTML":
                if (p != null)
                  throw Error(o(137, t));
                break;
              default:
                yl(
                  l,
                  t,
                  v,
                  p,
                  e,
                  S
                );
            }
        return;
      default:
        if (Si(t)) {
          for (var vl in a)
            p = a[vl], a.hasOwnProperty(vl) && p !== void 0 && !e.hasOwnProperty(vl) && cf(
              l,
              t,
              vl,
              void 0,
              e,
              p
            );
          for (A in e)
            p = e[A], S = a[A], !e.hasOwnProperty(A) || p === S || p === void 0 && S === void 0 || cf(
              l,
              t,
              A,
              p,
              e,
              S
            );
          return;
        }
    }
    for (var h in a)
      p = a[h], a.hasOwnProperty(h) && p != null && !e.hasOwnProperty(h) && yl(l, t, h, null, e, p);
    for (z in e)
      p = e[z], S = a[z], !e.hasOwnProperty(z) || p === S || p == null && S == null || yl(l, t, z, p, e, S);
  }
  function tr(l) {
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
  function Km() {
    if (typeof performance.getEntriesByType == "function") {
      for (var l = 0, t = 0, a = performance.getEntriesByType("resource"), e = 0; e < a.length; e++) {
        var n = a[e], u = n.transferSize, i = n.initiatorType, c = n.duration;
        if (u && c && tr(i)) {
          for (i = 0, c = n.responseEnd, e += 1; e < a.length; e++) {
            var s = a[e], v = s.startTime;
            if (v > c) break;
            var A = s.transferSize, z = s.initiatorType;
            A && tr(z) && (s = s.responseEnd, i += A * (s < c ? 1 : (c - v) / (s - v)));
          }
          if (--e, t += 8 * (u + i) / (n.duration / 1e3), l++, 10 < l) break;
        }
      }
      if (0 < l) return t / l / 1e6;
    }
    return navigator.connection && (l = navigator.connection.downlink, typeof l == "number") ? l : 5;
  }
  var ff = null, sf = null;
  function ku(l) {
    return l.nodeType === 9 ? l : l.ownerDocument;
  }
  function ar(l) {
    switch (l) {
      case "http://www.w3.org/2000/svg":
        return 1;
      case "http://www.w3.org/1998/Math/MathML":
        return 2;
      default:
        return 0;
    }
  }
  function er(l, t) {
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
  var df = null;
  function wm() {
    var l = window.event;
    return l && l.type === "popstate" ? l === df ? !1 : (df = l, !0) : (df = null, !1);
  }
  var nr = typeof setTimeout == "function" ? setTimeout : void 0, Jm = typeof clearTimeout == "function" ? clearTimeout : void 0, ur = typeof Promise == "function" ? Promise : void 0, km = typeof queueMicrotask == "function" ? queueMicrotask : typeof ur < "u" ? function(l) {
    return ur.resolve(null).then(l).catch(Wm);
  } : nr;
  function Wm(l) {
    setTimeout(function() {
      throw l;
    });
  }
  function Ta(l) {
    return l === "head";
  }
  function ir(l, t) {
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
            u[Je] || c === "SCRIPT" || c === "STYLE" || c === "LINK" && u.rel.toLowerCase() === "stylesheet" || a.removeChild(u), u = i;
          }
        } else
          a === "body" && Mn(l.ownerDocument.body);
      a = n;
    } while (a);
    Ye(t);
  }
  function cr(l, t) {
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
  function rf(l) {
    var t = l.firstChild;
    for (t && t.nodeType === 10 && (t = t.nextSibling); t; ) {
      var a = t;
      switch (t = t.nextSibling, a.nodeName) {
        case "HTML":
        case "HEAD":
        case "BODY":
          rf(a), vi(a);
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
  function $m(l, t, a, e) {
    for (; l.nodeType === 1; ) {
      var n = a;
      if (l.nodeName.toLowerCase() !== t.toLowerCase()) {
        if (!e && (l.nodeName !== "INPUT" || l.type !== "hidden"))
          break;
      } else if (e) {
        if (!l[Je])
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
      if (l = Ut(l.nextSibling), l === null) break;
    }
    return null;
  }
  function Fm(l, t, a) {
    if (t === "") return null;
    for (; l.nodeType !== 3; )
      if ((l.nodeType !== 1 || l.nodeName !== "INPUT" || l.type !== "hidden") && !a || (l = Ut(l.nextSibling), l === null)) return null;
    return l;
  }
  function fr(l, t) {
    for (; l.nodeType !== 8; )
      if ((l.nodeType !== 1 || l.nodeName !== "INPUT" || l.type !== "hidden") && !t || (l = Ut(l.nextSibling), l === null)) return null;
    return l;
  }
  function mf(l) {
    return l.data === "$?" || l.data === "$~";
  }
  function hf(l) {
    return l.data === "$!" || l.data === "$?" && l.ownerDocument.readyState !== "loading";
  }
  function Im(l, t) {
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
  function Ut(l) {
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
  var yf = null;
  function sr(l) {
    l = l.nextSibling;
    for (var t = 0; l; ) {
      if (l.nodeType === 8) {
        var a = l.data;
        if (a === "/$" || a === "/&") {
          if (t === 0)
            return Ut(l.nextSibling);
          t--;
        } else
          a !== "$" && a !== "$!" && a !== "$?" && a !== "$~" && a !== "&" || t++;
      }
      l = l.nextSibling;
    }
    return null;
  }
  function or(l) {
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
  function dr(l, t, a) {
    switch (t = ku(a), l) {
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
    vi(l);
  }
  var Mt = /* @__PURE__ */ new Map(), rr = /* @__PURE__ */ new Set();
  function Wu(l) {
    return typeof l.getRootNode == "function" ? l.getRootNode() : l.nodeType === 9 ? l : l.ownerDocument;
  }
  var na = _.d;
  _.d = {
    f: Pm,
    r: lh,
    D: th,
    C: ah,
    L: eh,
    m: nh,
    X: ih,
    S: uh,
    M: ch
  };
  function Pm() {
    var l = na.f(), t = Gu();
    return l || t;
  }
  function lh(l) {
    var t = ee(l);
    t !== null && t.tag === 5 && t.type === "form" ? Uo(t) : na.r(l);
  }
  var He = typeof document > "u" ? null : document;
  function mr(l, t, a) {
    var e = He;
    if (e && typeof t == "string" && t) {
      var n = At(t);
      n = 'link[rel="' + l + '"][href="' + n + '"]', typeof a == "string" && (n += '[crossorigin="' + a + '"]'), rr.has(n) || (rr.add(n), l = { rel: l, crossOrigin: a, href: t }, e.querySelector(n) === null && (t = e.createElement("link"), kl(t, "link", l), ql(t), e.head.appendChild(t)));
    }
  }
  function th(l) {
    na.D(l), mr("dns-prefetch", l, null);
  }
  function ah(l, t) {
    na.C(l, t), mr("preconnect", l, t);
  }
  function eh(l, t, a) {
    na.L(l, t, a);
    var e = He;
    if (e && l && t) {
      var n = 'link[rel="preload"][as="' + At(t) + '"]';
      t === "image" && a && a.imageSrcSet ? (n += '[imagesrcset="' + At(
        a.imageSrcSet
      ) + '"]', typeof a.imageSizes == "string" && (n += '[imagesizes="' + At(
        a.imageSizes
      ) + '"]')) : n += '[href="' + At(l) + '"]';
      var u = n;
      switch (t) {
        case "style":
          u = Le(l);
          break;
        case "script":
          u = Be(l);
      }
      Mt.has(u) || (l = j(
        {
          rel: "preload",
          href: t === "image" && a && a.imageSrcSet ? void 0 : l,
          as: t
        },
        a
      ), Mt.set(u, l), e.querySelector(n) !== null || t === "style" && e.querySelector(Dn(u)) || t === "script" && e.querySelector(Rn(u)) || (t = e.createElement("link"), kl(t, "link", l), ql(t), e.head.appendChild(t)));
    }
  }
  function nh(l, t) {
    na.m(l, t);
    var a = He;
    if (a && l) {
      var e = t && typeof t.as == "string" ? t.as : "script", n = 'link[rel="modulepreload"][as="' + At(e) + '"][href="' + At(l) + '"]', u = n;
      switch (e) {
        case "audioworklet":
        case "paintworklet":
        case "serviceworker":
        case "sharedworker":
        case "worker":
        case "script":
          u = Be(l);
      }
      if (!Mt.has(u) && (l = j({ rel: "modulepreload", href: l }, t), Mt.set(u, l), a.querySelector(n) === null)) {
        switch (e) {
          case "audioworklet":
          case "paintworklet":
          case "serviceworker":
          case "sharedworker":
          case "worker":
          case "script":
            if (a.querySelector(Rn(u)))
              return;
        }
        e = a.createElement("link"), kl(e, "link", l), ql(e), a.head.appendChild(e);
      }
    }
  }
  function uh(l, t, a) {
    na.S(l, t, a);
    var e = He;
    if (e && l) {
      var n = ne(e).hoistableStyles, u = Le(l);
      t = t || "default";
      var i = n.get(u);
      if (!i) {
        var c = { loading: 0, preload: null };
        if (i = e.querySelector(
          Dn(u)
        ))
          c.loading = 5;
        else {
          l = j(
            { rel: "stylesheet", href: l, "data-precedence": t },
            a
          ), (a = Mt.get(u)) && vf(l, a);
          var s = i = e.createElement("link");
          ql(s), kl(s, "link", l), s._p = new Promise(function(v, A) {
            s.onload = v, s.onerror = A;
          }), s.addEventListener("load", function() {
            c.loading |= 1;
          }), s.addEventListener("error", function() {
            c.loading |= 2;
          }), c.loading |= 4, $u(i, t, e);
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
  function ih(l, t) {
    na.X(l, t);
    var a = He;
    if (a && l) {
      var e = ne(a).hoistableScripts, n = Be(l), u = e.get(n);
      u || (u = a.querySelector(Rn(n)), u || (l = j({ src: l, async: !0 }, t), (t = Mt.get(n)) && pf(l, t), u = a.createElement("script"), ql(u), kl(u, "link", l), a.head.appendChild(u)), u = {
        type: "script",
        instance: u,
        count: 1,
        state: null
      }, e.set(n, u));
    }
  }
  function ch(l, t) {
    na.M(l, t);
    var a = He;
    if (a && l) {
      var e = ne(a).hoistableScripts, n = Be(l), u = e.get(n);
      u || (u = a.querySelector(Rn(n)), u || (l = j({ src: l, async: !0, type: "module" }, t), (t = Mt.get(n)) && pf(l, t), u = a.createElement("script"), ql(u), kl(u, "link", l), a.head.appendChild(u)), u = {
        type: "script",
        instance: u,
        count: 1,
        state: null
      }, e.set(n, u));
    }
  }
  function hr(l, t, a, e) {
    var n = (n = k.current) ? Wu(n) : null;
    if (!n) throw Error(o(446));
    switch (l) {
      case "meta":
      case "title":
        return null;
      case "style":
        return typeof a.precedence == "string" && typeof a.href == "string" ? (t = Le(a.href), a = ne(
          n
        ).hoistableStyles, e = a.get(t), e || (e = {
          type: "style",
          instance: null,
          count: 0,
          state: null
        }, a.set(t, e)), e) : { type: "void", instance: null, count: 0, state: null };
      case "link":
        if (a.rel === "stylesheet" && typeof a.href == "string" && typeof a.precedence == "string") {
          l = Le(a.href);
          var u = ne(
            n
          ).hoistableStyles, i = u.get(l);
          if (i || (n = n.ownerDocument || n, i = {
            type: "stylesheet",
            instance: null,
            count: 0,
            state: { loading: 0, preload: null }
          }, u.set(l, i), (u = n.querySelector(
            Dn(l)
          )) && !u._p && (i.instance = u, i.state.loading = 5), Mt.has(l) || (a = {
            rel: "preload",
            as: "style",
            href: a.href,
            crossOrigin: a.crossOrigin,
            integrity: a.integrity,
            media: a.media,
            hrefLang: a.hrefLang,
            referrerPolicy: a.referrerPolicy
          }, Mt.set(l, a), u || fh(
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
        return t = a.async, a = a.src, typeof a == "string" && t && typeof t != "function" && typeof t != "symbol" ? (t = Be(a), a = ne(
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
  function Le(l) {
    return 'href="' + At(l) + '"';
  }
  function Dn(l) {
    return 'link[rel="stylesheet"][' + l + "]";
  }
  function yr(l) {
    return j({}, l, {
      "data-precedence": l.precedence,
      precedence: null
    });
  }
  function fh(l, t, a, e) {
    l.querySelector('link[rel="preload"][as="style"][' + t + "]") ? e.loading = 1 : (t = l.createElement("link"), e.preload = t, t.addEventListener("load", function() {
      return e.loading |= 1;
    }), t.addEventListener("error", function() {
      return e.loading |= 2;
    }), kl(t, "link", a), ql(t), l.head.appendChild(t));
  }
  function Be(l) {
    return '[src="' + At(l) + '"]';
  }
  function Rn(l) {
    return "script[async]" + l;
  }
  function vr(l, t, a) {
    if (t.count++, t.instance === null)
      switch (t.type) {
        case "style":
          var e = l.querySelector(
            'style[data-href~="' + At(a.href) + '"]'
          );
          if (e)
            return t.instance = e, ql(e), e;
          var n = j({}, a, {
            "data-href": a.href,
            "data-precedence": a.precedence,
            href: null,
            precedence: null
          });
          return e = (l.ownerDocument || l).createElement(
            "style"
          ), ql(e), kl(e, "style", n), $u(e, a.precedence, l), t.instance = e;
        case "stylesheet":
          n = Le(a.href);
          var u = l.querySelector(
            Dn(n)
          );
          if (u)
            return t.state.loading |= 4, t.instance = u, ql(u), u;
          e = yr(a), (n = Mt.get(n)) && vf(e, n), u = (l.ownerDocument || l).createElement("link"), ql(u);
          var i = u;
          return i._p = new Promise(function(c, s) {
            i.onload = c, i.onerror = s;
          }), kl(u, "link", e), t.state.loading |= 4, $u(u, a.precedence, l), t.instance = u;
        case "script":
          return u = Be(a.src), (n = l.querySelector(
            Rn(u)
          )) ? (t.instance = n, ql(n), n) : (e = a, (n = Mt.get(u)) && (e = j({}, a), pf(e, n)), l = l.ownerDocument || l, n = l.createElement("script"), ql(n), kl(n, "link", e), l.head.appendChild(n), t.instance = n);
        case "void":
          return null;
        default:
          throw Error(o(443, t.type));
      }
    else
      t.type === "stylesheet" && (t.state.loading & 4) === 0 && (e = t.instance, t.state.loading |= 4, $u(e, a.precedence, l));
    return t.instance;
  }
  function $u(l, t, a) {
    for (var e = a.querySelectorAll(
      'link[rel="stylesheet"][data-precedence],style[data-precedence]'
    ), n = e.length ? e[e.length - 1] : null, u = n, i = 0; i < e.length; i++) {
      var c = e[i];
      if (c.dataset.precedence === t) u = c;
      else if (u !== n) break;
    }
    u ? u.parentNode.insertBefore(l, u.nextSibling) : (t = a.nodeType === 9 ? a.head : a, t.insertBefore(l, t.firstChild));
  }
  function vf(l, t) {
    l.crossOrigin == null && (l.crossOrigin = t.crossOrigin), l.referrerPolicy == null && (l.referrerPolicy = t.referrerPolicy), l.title == null && (l.title = t.title);
  }
  function pf(l, t) {
    l.crossOrigin == null && (l.crossOrigin = t.crossOrigin), l.referrerPolicy == null && (l.referrerPolicy = t.referrerPolicy), l.integrity == null && (l.integrity = t.integrity);
  }
  var Fu = null;
  function pr(l, t, a) {
    if (Fu === null) {
      var e = /* @__PURE__ */ new Map(), n = Fu = /* @__PURE__ */ new Map();
      n.set(a, e);
    } else
      n = Fu, e = n.get(a), e || (e = /* @__PURE__ */ new Map(), n.set(a, e));
    if (e.has(l)) return e;
    for (e.set(l, null), a = a.getElementsByTagName(l), n = 0; n < a.length; n++) {
      var u = a[n];
      if (!(u[Je] || u[Vl] || l === "link" && u.getAttribute("rel") === "stylesheet") && u.namespaceURI !== "http://www.w3.org/2000/svg") {
        var i = u.getAttribute(t) || "";
        i = l + i;
        var c = e.get(i);
        c ? c.push(u) : e.set(i, [u]);
      }
    }
    return e;
  }
  function gr(l, t, a) {
    l = l.ownerDocument || l, l.head.insertBefore(
      a,
      t === "title" ? l.querySelector("head > title") : null
    );
  }
  function sh(l, t, a) {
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
  function br(l) {
    return !(l.type === "stylesheet" && (l.state.loading & 3) === 0);
  }
  function oh(l, t, a, e) {
    if (a.type === "stylesheet" && (typeof e.media != "string" || matchMedia(e.media).matches !== !1) && (a.state.loading & 4) === 0) {
      if (a.instance === null) {
        var n = Le(e.href), u = t.querySelector(
          Dn(n)
        );
        if (u) {
          t = u._p, t !== null && typeof t == "object" && typeof t.then == "function" && (l.count++, l = Iu.bind(l), t.then(l, l)), a.state.loading |= 4, a.instance = u, ql(u);
          return;
        }
        u = t.ownerDocument || t, e = yr(e), (n = Mt.get(n)) && vf(e, n), u = u.createElement("link"), ql(u);
        var i = u;
        i._p = new Promise(function(c, s) {
          i.onload = c, i.onerror = s;
        }), kl(u, "link", e), a.instance = u;
      }
      l.stylesheets === null && (l.stylesheets = /* @__PURE__ */ new Map()), l.stylesheets.set(a, t), (t = a.state.preload) && (a.state.loading & 3) === 0 && (l.count++, a = Iu.bind(l), t.addEventListener("load", a), t.addEventListener("error", a));
    }
  }
  var gf = 0;
  function dh(l, t) {
    return l.stylesheets && l.count === 0 && li(l, l.stylesheets), 0 < l.count || 0 < l.imgCount ? function(a) {
      var e = setTimeout(function() {
        if (l.stylesheets && li(l, l.stylesheets), l.unsuspend) {
          var u = l.unsuspend;
          l.unsuspend = null, u();
        }
      }, 6e4 + t);
      0 < l.imgBytes && gf === 0 && (gf = 62500 * Km());
      var n = setTimeout(
        function() {
          if (l.waitingForImages = !1, l.count === 0 && (l.stylesheets && li(l, l.stylesheets), l.unsuspend)) {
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
  function Iu() {
    if (this.count--, this.count === 0 && (this.imgCount === 0 || !this.waitingForImages)) {
      if (this.stylesheets) li(this, this.stylesheets);
      else if (this.unsuspend) {
        var l = this.unsuspend;
        this.unsuspend = null, l();
      }
    }
  }
  var Pu = null;
  function li(l, t) {
    l.stylesheets = null, l.unsuspend !== null && (l.count++, Pu = /* @__PURE__ */ new Map(), t.forEach(rh, l), Pu = null, Iu.call(l));
  }
  function rh(l, t) {
    if (!(t.state.loading & 4)) {
      var a = Pu.get(l);
      if (a) var e = a.get(null);
      else {
        a = /* @__PURE__ */ new Map(), Pu.set(l, a);
        for (var n = l.querySelectorAll(
          "link[data-precedence],style[data-precedence]"
        ), u = 0; u < n.length; u++) {
          var i = n[u];
          (i.nodeName === "LINK" || i.getAttribute("media") !== "not all") && (a.set(i.dataset.precedence, i), e = i);
        }
        e && a.set(null, e);
      }
      n = t.instance, i = n.getAttribute("data-precedence"), u = a.get(i) || e, u === e && a.set(null, n), a.set(i, n), this.count++, e = Iu.bind(this), n.addEventListener("load", e), n.addEventListener("error", e), u ? u.parentNode.insertBefore(n, u.nextSibling) : (l = l.nodeType === 9 ? l.head : l, l.insertBefore(n, l.firstChild)), t.state.loading |= 4;
    }
  }
  var Cn = {
    $$typeof: Ml,
    Provider: null,
    Consumer: null,
    _currentValue: Y,
    _currentValue2: Y,
    _threadCount: 0
  };
  function mh(l, t, a, e, n, u, i, c, s) {
    this.tag = 1, this.containerInfo = l, this.pingCache = this.current = this.pendingChildren = null, this.timeoutHandle = -1, this.callbackNode = this.next = this.pendingContext = this.context = this.cancelPendingCommit = null, this.callbackPriority = 0, this.expirationTimes = ri(-1), this.entangledLanes = this.shellSuspendCounter = this.errorRecoveryDisabledLanes = this.expiredLanes = this.warmLanes = this.pingedLanes = this.suspendedLanes = this.pendingLanes = 0, this.entanglements = ri(0), this.hiddenUpdates = ri(null), this.identifierPrefix = e, this.onUncaughtError = n, this.onCaughtError = u, this.onRecoverableError = i, this.pooledCache = null, this.pooledCacheLanes = 0, this.formState = s, this.incompleteTransitions = /* @__PURE__ */ new Map();
  }
  function Sr(l, t, a, e, n, u, i, c, s, v, A, z) {
    return l = new mh(
      l,
      t,
      a,
      i,
      s,
      v,
      A,
      z,
      c
    ), t = 1, u === !0 && (t |= 24), u = ht(3, null, null, t), l.current = u, u.stateNode = l, t = $i(), t.refCount++, l.pooledCache = t, t.refCount++, u.memoizedState = {
      element: e,
      isDehydrated: a,
      cache: t
    }, lc(u), l;
  }
  function Er(l) {
    return l ? (l = he, l) : he;
  }
  function Ar(l, t, a, e, n, u) {
    n = Er(n), e.context === null ? e.context = n : e.pendingContext = n, e = ma(t), e.payload = { element: a }, u = u === void 0 ? null : u, u !== null && (e.callback = u), a = ha(l, e, t), a !== null && (ot(a, l, t), dn(a, l, t));
  }
  function xr(l, t) {
    if (l = l.memoizedState, l !== null && l.dehydrated !== null) {
      var a = l.retryLane;
      l.retryLane = a !== 0 && a < t ? a : t;
    }
  }
  function bf(l, t) {
    xr(l, t), (l = l.alternate) && xr(l, t);
  }
  function Tr(l) {
    if (l.tag === 13 || l.tag === 31) {
      var t = Ya(l, 67108864);
      t !== null && ot(t, l, 67108864), bf(l, 67108864);
    }
  }
  function zr(l) {
    if (l.tag === 13 || l.tag === 31) {
      var t = bt();
      t = mi(t);
      var a = Ya(l, t);
      a !== null && ot(a, l, t), bf(l, t);
    }
  }
  var ti = !0;
  function hh(l, t, a, e) {
    var n = b.T;
    b.T = null;
    var u = _.p;
    try {
      _.p = 2, Sf(l, t, a, e);
    } finally {
      _.p = u, b.T = n;
    }
  }
  function yh(l, t, a, e) {
    var n = b.T;
    b.T = null;
    var u = _.p;
    try {
      _.p = 8, Sf(l, t, a, e);
    } finally {
      _.p = u, b.T = n;
    }
  }
  function Sf(l, t, a, e) {
    if (ti) {
      var n = Ef(e);
      if (n === null)
        uf(
          l,
          t,
          e,
          ai,
          a
        ), _r(l, e);
      else if (ph(
        n,
        l,
        t,
        a,
        e
      ))
        e.stopPropagation();
      else if (_r(l, e), t & 4 && -1 < vh.indexOf(l)) {
        for (; n !== null; ) {
          var u = ee(n);
          if (u !== null)
            switch (u.tag) {
              case 3:
                if (u = u.stateNode, u.current.memoizedState.isDehydrated) {
                  var i = Ca(u.pendingLanes);
                  if (i !== 0) {
                    var c = u;
                    for (c.pendingLanes |= 2, c.entangledLanes |= 2; i; ) {
                      var s = 1 << 31 - rt(i);
                      c.entanglements[1] |= s, i &= ~s;
                    }
                    qt(u), (il & 6) === 0 && (Yu = Pl() + 500, _n(0));
                  }
                }
                break;
              case 31:
              case 13:
                c = Ya(u, 2), c !== null && ot(c, u, 2), Gu(), bf(u, 2);
            }
          if (u = Ef(e), u === null && uf(
            l,
            t,
            e,
            ai,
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
    return l = Ai(l), Af(l);
  }
  var ai = null;
  function Af(l) {
    if (ai = null, l = ae(l), l !== null) {
      var t = B(l);
      if (t === null) l = null;
      else {
        var a = t.tag;
        if (a === 13) {
          if (l = X(t), l !== null) return l;
          l = null;
        } else if (a === 31) {
          if (l = al(t), l !== null) return l;
          l = null;
        } else if (a === 3) {
          if (t.stateNode.current.memoizedState.isDehydrated)
            return t.tag === 3 ? t.stateNode.containerInfo : null;
          l = null;
        } else t !== l && (l = null);
      }
    }
    return ai = l, null;
  }
  function Nr(l) {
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
        switch (Zn()) {
          case Vn:
            return 2;
          case jf:
            return 8;
          case Kn:
          case a0:
            return 32;
          case Hf:
            return 268435456;
          default:
            return 32;
        }
      default:
        return 32;
    }
  }
  var xf = !1, za = null, Na = null, _a = null, jn = /* @__PURE__ */ new Map(), Hn = /* @__PURE__ */ new Map(), Oa = [], vh = "mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset".split(
    " "
  );
  function _r(l, t) {
    switch (l) {
      case "focusin":
      case "focusout":
        za = null;
        break;
      case "dragenter":
      case "dragleave":
        Na = null;
        break;
      case "mouseover":
      case "mouseout":
        _a = null;
        break;
      case "pointerover":
      case "pointerout":
        jn.delete(t.pointerId);
        break;
      case "gotpointercapture":
      case "lostpointercapture":
        Hn.delete(t.pointerId);
    }
  }
  function Ln(l, t, a, e, n, u) {
    return l === null || l.nativeEvent !== u ? (l = {
      blockedOn: t,
      domEventName: a,
      eventSystemFlags: e,
      nativeEvent: u,
      targetContainers: [n]
    }, t !== null && (t = ee(t), t !== null && Tr(t)), l) : (l.eventSystemFlags |= e, t = l.targetContainers, n !== null && t.indexOf(n) === -1 && t.push(n), l);
  }
  function ph(l, t, a, e, n) {
    switch (t) {
      case "focusin":
        return za = Ln(
          za,
          l,
          t,
          a,
          e,
          n
        ), !0;
      case "dragenter":
        return Na = Ln(
          Na,
          l,
          t,
          a,
          e,
          n
        ), !0;
      case "mouseover":
        return _a = Ln(
          _a,
          l,
          t,
          a,
          e,
          n
        ), !0;
      case "pointerover":
        var u = n.pointerId;
        return jn.set(
          u,
          Ln(
            jn.get(u) || null,
            l,
            t,
            a,
            e,
            n
          )
        ), !0;
      case "gotpointercapture":
        return u = n.pointerId, Hn.set(
          u,
          Ln(
            Hn.get(u) || null,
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
  function Or(l) {
    var t = ae(l.target);
    if (t !== null) {
      var a = B(t);
      if (a !== null) {
        if (t = a.tag, t === 13) {
          if (t = X(a), t !== null) {
            l.blockedOn = t, Xf(l.priority, function() {
              zr(a);
            });
            return;
          }
        } else if (t === 31) {
          if (t = al(a), t !== null) {
            l.blockedOn = t, Xf(l.priority, function() {
              zr(a);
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
  function ei(l) {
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
        return t = ee(a), t !== null && Tr(t), l.blockedOn = a, !1;
      t.shift();
    }
    return !0;
  }
  function Ur(l, t, a) {
    ei(l) && a.delete(t);
  }
  function gh() {
    xf = !1, za !== null && ei(za) && (za = null), Na !== null && ei(Na) && (Na = null), _a !== null && ei(_a) && (_a = null), jn.forEach(Ur), Hn.forEach(Ur);
  }
  function ni(l, t) {
    l.blockedOn === t && (l.blockedOn = null, xf || (xf = !0, f.unstable_scheduleCallback(
      f.unstable_NormalPriority,
      gh
    )));
  }
  var ui = null;
  function Mr(l) {
    ui !== l && (ui = l, f.unstable_scheduleCallback(
      f.unstable_NormalPriority,
      function() {
        ui === l && (ui = null);
        for (var t = 0; t < l.length; t += 3) {
          var a = l[t], e = l[t + 1], n = l[t + 2];
          if (typeof e != "function") {
            if (Af(e || a) === null)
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
      return ni(s, l);
    }
    za !== null && ni(za, l), Na !== null && ni(Na, l), _a !== null && ni(_a, l), jn.forEach(t), Hn.forEach(t);
    for (var a = 0; a < Oa.length; a++) {
      var e = Oa[a];
      e.blockedOn === l && (e.blockedOn = null);
    }
    for (; 0 < Oa.length && (a = Oa[0], a.blockedOn === null); )
      Or(a), a.blockedOn === null && Oa.shift();
    if (a = (l.ownerDocument || l).$$reactFormReplay, a != null)
      for (e = 0; e < a.length; e += 3) {
        var n = a[e], u = a[e + 1], i = n[nt] || null;
        if (typeof u == "function")
          i || Mr(a);
        else if (i) {
          var c = null;
          if (u && u.hasAttribute("formAction")) {
            if (n = u, i = u[nt] || null)
              c = i.formAction;
            else if (Af(n) !== null) continue;
          } else c = i.action;
          typeof c == "function" ? a[e + 1] = c : (a.splice(e, 3), e -= 3), Mr(a);
        }
      }
  }
  function Dr() {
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
  ii.prototype.render = Tf.prototype.render = function(l) {
    var t = this._internalRoot;
    if (t === null) throw Error(o(409));
    var a = t.current, e = bt();
    Ar(a, e, l, t, null, null);
  }, ii.prototype.unmount = Tf.prototype.unmount = function() {
    var l = this._internalRoot;
    if (l !== null) {
      this._internalRoot = null;
      var t = l.containerInfo;
      Ar(l.current, 2, null, l, null, null), Gu(), t[te] = null;
    }
  };
  function ii(l) {
    this._internalRoot = l;
  }
  ii.prototype.unstable_scheduleHydration = function(l) {
    if (l) {
      var t = Gf();
      l = { blockedOn: null, target: l, priority: t };
      for (var a = 0; a < Oa.length && t !== 0 && t < Oa[a].priority; a++) ;
      Oa.splice(a, 0, l), a === 0 && Or(l);
    }
  };
  var Rr = g.version;
  if (Rr !== "19.2.3")
    throw Error(
      o(
        527,
        Rr,
        "19.2.3"
      )
    );
  _.findDOMNode = function(l) {
    var t = l._reactInternals;
    if (t === void 0)
      throw typeof l.render == "function" ? Error(o(188)) : (l = Object.keys(l).join(","), Error(o(268, l)));
    return l = T(t), l = l !== null ? V(l) : null, l = l === null ? null : l.stateNode, l;
  };
  var bh = {
    bundleType: 0,
    version: "19.2.3",
    rendererPackageName: "react-dom",
    currentDispatcherRef: b,
    reconcilerVersion: "19.2.3"
  };
  if (typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ < "u") {
    var ci = __REACT_DEVTOOLS_GLOBAL_HOOK__;
    if (!ci.isDisabled && ci.supportsFiber)
      try {
        Ve = ci.inject(
          bh
        ), dt = ci;
      } catch {
      }
  }
  return Yn.createRoot = function(l, t) {
    if (!R(l)) throw Error(o(299));
    var a = !1, e = "", n = qo, u = Go, i = Xo;
    return t != null && (t.unstable_strictMode === !0 && (a = !0), t.identifierPrefix !== void 0 && (e = t.identifierPrefix), t.onUncaughtError !== void 0 && (n = t.onUncaughtError), t.onCaughtError !== void 0 && (u = t.onCaughtError), t.onRecoverableError !== void 0 && (i = t.onRecoverableError)), t = Sr(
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
      Dr
    ), l[te] = t.current, nf(l), new Tf(t);
  }, Yn.hydrateRoot = function(l, t, a) {
    if (!R(l)) throw Error(o(299));
    var e = !1, n = "", u = qo, i = Go, c = Xo, s = null;
    return a != null && (a.unstable_strictMode === !0 && (e = !0), a.identifierPrefix !== void 0 && (n = a.identifierPrefix), a.onUncaughtError !== void 0 && (u = a.onUncaughtError), a.onCaughtError !== void 0 && (i = a.onCaughtError), a.onRecoverableError !== void 0 && (c = a.onRecoverableError), a.formState !== void 0 && (s = a.formState)), t = Sr(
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
      Dr
    ), t.context = Er(null), a = t.current, e = bt(), e = mi(e), n = ma(e), n.callback = null, ha(a, n, e), a = e, t.current.lanes = a, we(t, a), qt(t), l[te] = t.current, nf(l), new ii(t);
  }, Yn.version = "19.2.3", Yn;
}
var Qr;
function Uh() {
  if (Qr) return Nf.exports;
  Qr = 1;
  function f() {
    if (!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ > "u" || typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE != "function"))
      try {
        __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(f);
      } catch (g) {
        console.error(g);
      }
  }
  return f(), Nf.exports = Oh(), Nf.exports;
}
var Mh = Uh(), tl = Rf();
const Dh = (f) => f.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase(), Rh = (f) => f.replace(
  /^([A-Z])|[\s-_]+(\w)/g,
  (g, E, o) => o ? o.toUpperCase() : E.toLowerCase()
), Zr = (f) => {
  const g = Rh(f);
  return g.charAt(0).toUpperCase() + g.slice(1);
}, Kr = (...f) => f.filter((g, E, o) => !!g && g.trim() !== "" && o.indexOf(g) === E).join(" ").trim(), Ch = (f) => {
  for (const g in f)
    if (g.startsWith("aria-") || g === "role" || g === "title")
      return !0;
};
var jh = {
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
const Hh = tl.forwardRef(
  ({
    color: f = "currentColor",
    size: g = 24,
    strokeWidth: E = 2,
    absoluteStrokeWidth: o,
    className: R = "",
    children: B,
    iconNode: X,
    ...al
  }, U) => tl.createElement(
    "svg",
    {
      ref: U,
      ...jh,
      width: g,
      height: g,
      stroke: f,
      strokeWidth: o ? Number(E) * 24 / Number(g) : E,
      className: Kr("lucide", R),
      ...!B && !Ch(al) && { "aria-hidden": "true" },
      ...al
    },
    [
      ...X.map(([T, V]) => tl.createElement(T, V)),
      ...Array.isArray(B) ? B : [B]
    ]
  )
);
const Ia = (f, g) => {
  const E = tl.forwardRef(
    ({ className: o, ...R }, B) => tl.createElement(Hh, {
      ref: B,
      iconNode: g,
      className: Kr(
        `lucide-${Dh(Zr(f))}`,
        `lucide-${f}`,
        o
      ),
      ...R
    })
  );
  return E.displayName = Zr(f), E;
};
const Lh = [
  [
    "path",
    {
      d: "M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2",
      key: "169zse"
    }
  ]
], fi = Ia("activity", Lh);
const Bh = [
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
], Yh = Ia("clipboard-list", Bh);
const qh = [
  ["path", { d: "m9 10 3-3 3 3", key: "11gsxs" }],
  ["path", { d: "M12 13V7", key: "h0r20n" }],
  ["rect", { width: "20", height: "14", x: "2", y: "3", rx: "2", key: "48i651" }],
  ["path", { d: "M12 17v4", key: "1riwvh" }],
  ["path", { d: "M8 21h8", key: "1ev6f3" }]
], Gh = Ia("monitor-up", qh);
const Xh = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }],
  ["path", { d: "M9 3v18", key: "fh3hqa" }],
  ["path", { d: "m16 15-3-3 3-3", key: "14y99z" }]
], Qh = Ia("panel-left-close", Xh);
const Zh = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }],
  ["path", { d: "M9 3v18", key: "fh3hqa" }],
  ["path", { d: "m14 9 3 3-3 3", key: "8010ee" }]
], Vh = Ia("panel-left-open", Zh);
const Kh = [
  [
    "path",
    {
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "M12 8v4", key: "1got3b" }],
  ["path", { d: "M12 16h.01", key: "1drbdi" }]
], wh = Ia("shield-alert", Kh);
const Jh = [
  ["circle", { cx: "12", cy: "8", r: "5", key: "1hypcn" }],
  ["path", { d: "M20 21a8 8 0 0 0-16 0", key: "rfgkzh" }]
], wr = Ia("user-round", Jh), Jr = "登录状态待确认", kh = {
  IDLE: "等待开始",
  RUNNING: "正在采集",
  PAUSED: "已暂停",
  BLOCKED: "需要人工处理",
  COMPLETED: "已完成",
  CANCELLED: "已取消"
}, Wh = {
  SEARCH: "搜索条件",
  RESULTS: "读取候选",
  PROFILE_ENTRY: "进入人物资料",
  PROFILE_SECTION: "读取人物资料",
  COMPANY: "读取公司资料",
  COMMIT: "保存联系人",
  ADVANCE: "准备下一位"
}, $h = {
  START: "填写条件并开始",
  CONTINUE: "继续采集",
  PROFILE: "读取当前人物",
  RESULTS: "返回候选列表",
  RERUN_CURRENT: "从当前人物主页重新执行",
  USER_REVIEW: "请检查右侧页面后人工处理",
  RESULTS_CONTEXT: "查看采集结果"
};
function kr(f, { hasController: g = !1 } = {}) {
  const E = tt(f.task) ? f.task : tt(f.job) ? f.job : {}, o = tt(f.browser) ? f.browser : {}, R = rl(f.executionMode) ?? "PREVIEW_READONLY", B = tt(f.browserBridge) ? f.browserBridge : {}, X = tt(f.counts) ? f.counts : E, al = qn(X.target ?? X.total), U = Ph({
    total: al,
    completed: qn(X.completed),
    failed: qn(X.failed),
    needsHuman: qn(X.blocked ?? X.needsHuman)
  }), T = rl(f.status ?? E.status) ?? "IDLE", V = tt(f.currentContact) ? f.currentContact : null, j = rl(f.taskId ?? E.taskId);
  return {
    bridge: B,
    bridgeMode: R === "BROWSER_BRIDGE",
    bridgeAuthenticated: rl(B.status) === "AUTHENTICATED",
    account: l1(tt(f.account) ? f.account : null, o),
    browser: o,
    counts: X,
    total: al,
    progress: U,
    fields: a1(
      tt(f.currentRecord) ? f.currentRecord : null,
      Array.isArray(f.currentEvidence) ? f.currentEvidence : []
    ),
    recent: n1(Array.isArray(f.recentResults) ? f.recentResults.filter(tt) : []),
    status: T,
    statusLabel: kh[T] ?? T,
    phaseLabel: Wh[rl(f.phase ?? E.phase) ?? ""] ?? "等待开始",
    operator: rl(f.currentOperatorLabel) ?? "等待下一步",
    controlled: R === "ELECTRON_CONTROLLED" && g,
    availability: tt(f.controlAvailability) ? f.controlAvailability : {},
    taskId: j,
    epoch: qn(f.epoch ?? E.epoch),
    needsHuman: T === "BLOCKED" || o.needsHuman === !0 || U.needsHuman > 0,
    contactName: j ? (V && rl(V.fullName)) ?? "当前联系人" : "等待开始",
    blockedReason: rl(f.blockedReason ?? E.blockedReason),
    nextStepLabel: $h[rl(f.safeNextStep ?? E.safeNextStep) ?? ""] ?? "请人工确认"
  };
}
function Fh(f) {
  return {
    UNPAIRED: "尚未连接",
    PAIRING: "正在配对",
    WAITING_FOR_LOGIN: "等待你登录",
    SECURITY_CHECK: "等待你完成安全验证",
    UNKNOWN: "页面状态待确认"
  }[f] ?? "等待连接";
}
const Ih = [
  ["fullName", "联系人姓名"],
  ["title", "当前职位"],
  ["companyName", "所属公司"],
  ["linkedinUrl", "LinkedIn 主页"],
  ["sourceUrl", "采集来源"],
  ["collectedAt", "采集时间"]
];
function Ph(f) {
  const g = si(f.completed), E = si(f.failed), o = si(f.needsHuman), R = si(f.total), B = g + E, X = R === 0 ? 0 : Math.min(100, Math.max(0, Math.round(B / R * 100)));
  return { processed: B, pending: Math.max(0, R - B), percent: X, needsHuman: o };
}
function l1(f, g) {
  const E = g.status === "已登录", o = g.status === Jr;
  return !f || !E ? {
    name: E ? "正在读取账号资料" : o ? "登录状态待确认" : "尚未登录",
    role: E ? "等待资料页返回" : o ? "当前页面无法判定，请打开领英首页或个人主页" : "请在右侧登录 LinkedIn",
    company: null,
    location: null,
    observedAt: null,
    avatarAvailable: !1,
    avatarUrl: null
  } : {
    name: rl(f.fullName) ?? "账号资料未返回",
    role: rl(f.title) ? `资料声明职位：${rl(f.title)}` : rl(f.headline) ?? "职位尚未声明",
    company: rl(f.companyName) ? `资料声明公司：${rl(f.companyName)}` : null,
    location: rl(f.location),
    observedAt: rl(f.observedAt),
    avatarAvailable: f.avatarAvailable === !0,
    avatarUrl: t1(f.avatarUrl)
  };
}
function t1(f) {
  const g = rl(f);
  if (!g) return null;
  try {
    const E = new URL(g);
    return E.protocol !== "https:" ? null : /^(?:[^.]+\.)*licdn\.(?:com|cn)$/u.test(E.hostname) ? E.href : null;
  } catch {
    return null;
  }
}
function a1(f, g = []) {
  const E = e1(f), o = tt(E?.fieldStates) ? E.fieldStates : null, R = g.length > 0 ? g : Array.isArray(f?.evidence) ? f.evidence : [];
  return Ih.map(([B, X]) => {
    const al = rl(E?.[B]), U = R.find((T) => tt(T) && T.field === B);
    return {
      key: B,
      name: X,
      value: al,
      valueLabel: al ?? "尚未获取",
      status: rl(o?.[B]) ?? "等待获取",
      evidence: tt(U) ? rl(U.excerpt) : null
    };
  });
}
function e1(f) {
  if (!f) return null;
  if (!tt(f.identity)) return f;
  const g = Array.isArray(f.currentRoles) ? f.currentRoles.filter(tt) : [], E = g.length === 1 ? g[0] : null;
  return {
    fullName: f.identity.fullName ?? null,
    title: E?.title ?? null,
    companyName: E?.companyName ?? null,
    linkedinUrl: f.canonicalProfileUrl ?? null,
    sourceUrl: f.canonicalProfileUrl ?? null,
    collectedAt: f.observedAt ?? null,
    fieldStates: g.length > 1 ? { title: "未知", companyName: "未知" } : f.fieldStates,
    evidence: f.evidence
  };
}
function n1(f) {
  return f.map((g, E) => ({
    recordId: rl(g.recordId) ?? `record-${E}`,
    name: rl(g.fullName) ?? "未命名联系人",
    title: rl(g.title) ?? "职位尚未获取",
    company: rl(g.companyName) ?? "公司尚未获取",
    linkedinUrl: rl(g.linkedinUrl),
    sourceUrl: rl(g.sourceUrl),
    collectedAt: rl(g.collectedAt),
    status: rl(g.status) ?? "状态未知"
  }));
}
function rl(f) {
  return typeof f == "string" && f.trim() !== "" ? f : null;
}
function tt(f) {
  return f !== null && typeof f == "object" && !Array.isArray(f);
}
function si(f) {
  return Number.isFinite(f) && f >= 0 ? f : 0;
}
function qn(f) {
  return typeof f == "number" && Number.isFinite(f) && f >= 0 ? f : 0;
}
const u1 = [
  ["PERSON_BASIC", "基础资料"],
  ["ABOUT", "简介"],
  ["EXPERIENCE", "经历"],
  ["EDUCATION", "教育"],
  ["SKILLS", "技能"],
  ["CONTACTS", "联系方式"],
  ["ACTIVITIES", "近期动态"],
  ["COMPANY_OVERVIEW", "公司概览"]
], i1 = ["5", "10"], c1 = ["5", "10", "20"], f1 = "正在读取账号资料";
function s1(f) {
  return f.observedAt ? `/api/account/avatar?v=${encodeURIComponent(f.observedAt)}` : null;
}
function o1({
  state: f,
  controller: g,
  liveControls: E = null,
  liveLog: o = [],
  statusLabelOverride: R = null,
  view: B,
  focusLogin: X = !1,
  onFocusLogin: al,
  onExitFocus: U,
  eyebrow: T = "领英 · 本地采集",
  headerSlot: V,
  avatarSrc: j = s1,
  readonlyNote: ml = "仅桌面应用可执行采集；当前为本机只读预览。",
  showFocusControls: Xl = !0,
  roundSearchLabel: Ll = null
}) {
  const El = B ?? kr(
    f.runtime,
    { hasController: g !== null }
  ), { account: Al, browser: Yl, counts: Fl, total: Ml, progress: _l, fields: Il, recent: fl, status: H, statusLabel: xl, phaseLabel: at, operator: Dt, controlled: Dl, availability: Tl, taskId: Ql, epoch: et, needsHuman: w } = El, b = E !== null, [_, Y] = tl.useState(""), [ul, sl] = tl.useState(""), [r, N] = tl.useState(""), [O, D] = tl.useState("5"), [Q, k] = tl.useState("3"), [ll, Zl] = tl.useState(["PERSON_BASIC", "EXPERIENCE"]), [cl, St] = tl.useState(!1), [Ma, Xe] = tl.useState(!1), Pa = oi(Fl.completed), Rt = oi(Fl.failed), Da = Ml, le = Da === 0 ? 0 : Math.min(100, Math.round(Pa / Da * 100)), Xn = H === "COMPLETED" || H === "CANCELLED", Qn = b && Al.name === f1, Gt = tl.useMemo(() => E ? { start: E.canStart, pause: !1, rerun: !1, end: !1 } : {
    start: Dl && Tl.startTask !== !1 && H === "IDLE" && _.trim().length > 0,
    pause: Dl && Tl.pauseAndTakeOver !== !1 && H === "RUNNING" && Ql !== null,
    rerun: Dl && Tl.rerunCurrent !== !1 && H === "PAUSED" && Ql !== null,
    end: Dl && Tl.endTask !== !1 && H === "RUNNING" && Ql !== null
  }, [Tl, Dl, Ql, _, H, E]);
  async function Qe(G) {
    if (G.preventDefault(), !!Gt.start) {
      if (E) {
        St(!0);
        try {
          await E.onStart(Number(O), _.trim());
        } finally {
          St(!1);
        }
        return;
      }
      if (g) {
        St(!0);
        try {
          await g.startTask({
            requestNonce: `renderer-${Date.now()}-${Math.random().toString(36).slice(2)}`,
            search: { keyword: _.trim(), title: ul.trim(), location: r.trim() },
            scope: [...ll].sort(),
            targetCount: Number(O),
            activityLimit: Number(Q)
          });
        } finally {
          St(!1);
        }
      }
    }
  }
  async function Ra(G) {
    if (!(!g || !Ql || cl) && !(G === "endTask" && typeof window.confirm == "function" && !window.confirm("确认结束当前采集任务？已保存的联系人会保留。"))) {
      St(!0);
      try {
        await g[G]({ taskId: Ql, expectedEpoch: et });
      } finally {
        St(!1);
      }
    }
  }
  return /* @__PURE__ */ m.jsxs("aside", { className: "guided-panel", "aria-label": "采集任务面板", children: [
    /* @__PURE__ */ m.jsxs("header", { className: "panel-header collection-header", children: [
      V,
      /* @__PURE__ */ m.jsxs("div", { className: "panel-header-title-row", children: [
        /* @__PURE__ */ m.jsxs("div", { children: [
          /* @__PURE__ */ m.jsx("span", { className: "eyebrow", children: T }),
          /* @__PURE__ */ m.jsx("h1", { children: "领英采集工作台" }),
          /* @__PURE__ */ m.jsx("h2", { className: "sr-only", children: "AI 实时采集" })
        ] }),
        /* @__PURE__ */ m.jsxs("div", { className: "header-actions", children: [
          Xl && (X ? /* @__PURE__ */ m.jsx("button", { type: "button", className: "focus-exit", onClick: U, children: "退出专注" }) : /* @__PURE__ */ m.jsx("button", { type: "button", className: "focus-login", onClick: al, children: "专注登录/验证" })),
          /* @__PURE__ */ m.jsx("span", { className: `collection-status${Xn ? " is-done" : ""}`, children: R ?? xl })
        ] })
      ] })
    ] }),
    /* @__PURE__ */ m.jsxs("div", { className: "collection-panel-body", children: [
      X && /* @__PURE__ */ m.jsx("p", { className: "focus-note", children: "Google/Apple 可能要求额外安全验证；如系统凭据不可用，请使用页面提供的其它方式或 LinkedIn 邮箱密码。应用不会代替你点击或输入验证码。" }),
      /* @__PURE__ */ m.jsxs("form", { className: "collection-card task-card collection-form", onSubmit: Qe, "aria-label": "采集条件", children: [
        /* @__PURE__ */ m.jsxs("div", { className: "collection-card-heading", children: [
          /* @__PURE__ */ m.jsx(Yh, { size: 16 }),
          /* @__PURE__ */ m.jsx("span", { children: "采集条件" })
        ] }),
        !b && /* @__PURE__ */ m.jsxs("label", { className: "collection-field", children: [
          "关键词 *",
          /* @__PURE__ */ m.jsx("input", { "aria-label": "关键词", value: _, onChange: (G) => Y(G.target.value), placeholder: "例如：工业自动化" })
        ] }),
        !b && /* @__PURE__ */ m.jsxs("div", { className: "collection-field-row", children: [
          /* @__PURE__ */ m.jsxs("label", { className: "collection-field", children: [
            "职位",
            /* @__PURE__ */ m.jsx("input", { "aria-label": "职位", value: ul, onChange: (G) => sl(G.target.value) })
          ] }),
          /* @__PURE__ */ m.jsxs("label", { className: "collection-field", children: [
            "地区",
            /* @__PURE__ */ m.jsx("input", { "aria-label": "地区", value: r, onChange: (G) => N(G.target.value) })
          ] })
        ] }),
        b && /* @__PURE__ */ m.jsxs("label", { className: "collection-field", children: [
          "关键词（可选）",
          /* @__PURE__ */ m.jsx("input", { "aria-label": "关键词", value: _, onChange: (G) => Y(G.target.value), placeholder: "留空则采集当前页面已经搜好的结果" })
        ] }),
        b && /* @__PURE__ */ m.jsx("p", { className: "readonly-note", children: "填了关键词，点开始会自动帮你跳转到领英搜索结果页再采集；留空则维持现状，采集你已经在右侧页面搜过的结果。职位、地区暂不支持，可以写进关键词里。" }),
        /* @__PURE__ */ m.jsxs("label", { className: "collection-field", children: [
          "目标数量",
          /* @__PURE__ */ m.jsx("select", { "aria-label": "目标数量", value: O, onChange: (G) => D(G.target.value), children: (b ? i1 : c1).map((G) => /* @__PURE__ */ m.jsxs("option", { value: G, children: [
            G,
            " 位"
          ] }, G)) })
        ] }),
        !b && /* @__PURE__ */ m.jsxs("label", { className: "collection-field", children: [
          "动态读取上限",
          /* @__PURE__ */ m.jsxs("select", { "aria-label": "动态读取上限", value: Q, onChange: (G) => k(G.target.value), children: [
            /* @__PURE__ */ m.jsx("option", { value: "0", children: "0 条" }),
            /* @__PURE__ */ m.jsx("option", { value: "3", children: "3 条" }),
            /* @__PURE__ */ m.jsx("option", { value: "5", children: "5 条" })
          ] })
        ] }),
        b ? /* @__PURE__ */ m.jsxs("fieldset", { className: "scope-fieldset", children: [
          /* @__PURE__ */ m.jsx("legend", { children: "采集内容" }),
          /* @__PURE__ */ m.jsx("p", { className: "scope-full-note", children: "全量采集：基础资料、经历、简介、教育、技能、联系方式（仅页面明确展示的）、近期动态、关注者数、头像，以及页面上出现的其余全部公开模块。读不到的字段如实留空，不猜测。" })
        ] }) : /* @__PURE__ */ m.jsxs("fieldset", { className: "scope-fieldset", children: [
          /* @__PURE__ */ m.jsx("legend", { children: "采集内容" }),
          u1.map(([G, Ze]) => /* @__PURE__ */ m.jsxs("label", { children: [
            /* @__PURE__ */ m.jsx(
              "input",
              {
                type: "checkbox",
                checked: ll.includes(G),
                onChange: (Pl) => Zl((Zn) => Pl.target.checked ? [...Zn, G] : Zn.filter((Vn) => Vn !== G))
              }
            ),
            Ze
          ] }, G))
        ] }),
        /* @__PURE__ */ m.jsx("button", { className: "start-collection-button", type: "submit", disabled: !Gt.start || cl, children: "开始采集" }),
        !Dl && !E && /* @__PURE__ */ m.jsx("p", { className: "readonly-note", children: ml })
      ] }),
      /* @__PURE__ */ m.jsxs("section", { className: "collection-card account-card", "aria-labelledby": "account-title", children: [
        /* @__PURE__ */ m.jsx(d1, { account: Al, avatarSrc: j }),
        /* @__PURE__ */ m.jsxs("div", { className: "account-copy", children: [
          /* @__PURE__ */ m.jsxs("div", { className: "collection-card-heading", children: [
            /* @__PURE__ */ m.jsx(wr, { size: 15 }),
            /* @__PURE__ */ m.jsx("span", { children: "当前登录账号" })
          ] }),
          Qn ? /* @__PURE__ */ m.jsxs(m.Fragment, { children: [
            /* @__PURE__ */ m.jsx("h2", { id: "account-title", children: "账号资料暂时读不到" }),
            /* @__PURE__ */ m.jsx("p", { children: "这个页面的导航里没有指向你本人主页的链接，暂时解析不出姓名与头像；不影响下方的采集功能。" }),
            /* @__PURE__ */ m.jsx("p", { children: "打开你自己的 LinkedIn 主页可以让这里补上资料。" })
          ] }) : /* @__PURE__ */ m.jsxs(m.Fragment, { children: [
            /* @__PURE__ */ m.jsx("h2", { id: "account-title", children: Al.name }),
            /* @__PURE__ */ m.jsx("p", { children: Al.role }),
            Al.company && /* @__PURE__ */ m.jsx("p", { children: Al.company }),
            Al.location && /* @__PURE__ */ m.jsx("p", { children: Al.location }),
            Al.observedAt && /* @__PURE__ */ m.jsxs("time", { className: "account-observed", dateTime: Al.observedAt, children: [
              "观察于 ",
              h1(Al.observedAt)
            ] })
          ] })
        ] }),
        /* @__PURE__ */ m.jsx("span", { className: "browser-state", children: Wr(Yl.status) ?? "等待登录" }),
        w && /* @__PURE__ */ m.jsxs("span", { className: "human-alert", children: [
          /* @__PURE__ */ m.jsx(wh, { size: 13 }),
          "请人工处理"
        ] })
      ] }),
      /* @__PURE__ */ m.jsxs("section", { className: "collection-card task-status-card", "aria-labelledby": "status-title", children: [
        /* @__PURE__ */ m.jsxs("div", { className: "collection-card-heading", children: [
          /* @__PURE__ */ m.jsx(fi, { size: 15 }),
          /* @__PURE__ */ m.jsx("span", { children: "任务状态" })
        ] }),
        /* @__PURE__ */ m.jsx("h2", { id: "status-title", children: El.contactName }),
        /* @__PURE__ */ m.jsxs("p", { className: "current-action", children: [
          Dt,
          " · ",
          at
        ] }),
        Xn ? /* @__PURE__ */ m.jsxs("p", { className: "safe-next-step", children: [
          "已结束：",
          oi(Fl.completed),
          " 已完成 / ",
          oi(Fl.failed),
          " 失败，可在下方查看结果"
        ] }) : /* @__PURE__ */ m.jsxs("p", { className: "safe-next-step", children: [
          "下一步：",
          El.nextStepLabel
        ] }),
        Ll && /* @__PURE__ */ m.jsxs("p", { className: "round-search-label", children: [
          "本轮搜索条件：",
          Ll
        ] }),
        /* @__PURE__ */ m.jsx("progress", { max: 100, value: le, "aria-label": "采集进度" }),
        /* @__PURE__ */ m.jsxs("div", { className: "progress-meta", children: [
          /* @__PURE__ */ m.jsxs("span", { children: [
            Pa,
            " / ",
            Da,
            " 位",
            Rt > 0 ? ` · 另有 ${Rt} 次失败` : ""
          ] }),
          /* @__PURE__ */ m.jsxs("span", { children: [
            le,
            "%"
          ] })
        ] }),
        /* @__PURE__ */ m.jsxs("div", { className: "summary-grid", "aria-label": "采集统计", children: [
          /* @__PURE__ */ m.jsxs("div", { children: [
            /* @__PURE__ */ m.jsx("strong", { children: Pa }),
            /* @__PURE__ */ m.jsx("span", { children: "已完成" })
          ] }),
          /* @__PURE__ */ m.jsxs("div", { children: [
            /* @__PURE__ */ m.jsx("strong", { children: Rt }),
            /* @__PURE__ */ m.jsx("span", { children: "失败" })
          ] }),
          /* @__PURE__ */ m.jsxs("div", { children: [
            /* @__PURE__ */ m.jsx("strong", { children: _l.needsHuman }),
            /* @__PURE__ */ m.jsx("span", { children: "人工处理" })
          ] })
        ] }),
        El.blockedReason && /* @__PURE__ */ m.jsx("p", { className: "blocked-reason", children: El.blockedReason })
      ] }),
      /* @__PURE__ */ m.jsxs("section", { className: "collection-card fields-card", "aria-labelledby": "field-title", children: [
        /* @__PURE__ */ m.jsxs("div", { className: "section-heading compact", children: [
          /* @__PURE__ */ m.jsxs("div", { children: [
            /* @__PURE__ */ m.jsxs("div", { className: "collection-card-heading", children: [
              /* @__PURE__ */ m.jsx(fi, { size: 15 }),
              /* @__PURE__ */ m.jsx("span", { children: "资料字段" })
            ] }),
            /* @__PURE__ */ m.jsx("h2", { id: "field-title", children: "字段与证据" })
          ] }),
          /* @__PURE__ */ m.jsx("span", { className: "field-note", children: "「尚未获取」不代表信息不存在，只是还没读到" })
        ] }),
        /* @__PURE__ */ m.jsx("div", { className: "field-list", "aria-live": "polite", children: Il.map((G) => /* @__PURE__ */ m.jsxs("article", { className: "field-row", children: [
          /* @__PURE__ */ m.jsxs("div", { className: "field-content", children: [
            /* @__PURE__ */ m.jsx("span", { className: "field-name", children: G.name }),
            /* @__PURE__ */ m.jsx("strong", { className: G.value ? void 0 : "muted", children: G.valueLabel })
          ] }),
          /* @__PURE__ */ m.jsxs("div", { className: "field-meta", children: [
            /* @__PURE__ */ m.jsx("span", { className: "field-status", children: G.status }),
            G.evidence && /* @__PURE__ */ m.jsx("small", { children: G.evidence })
          ] })
        ] }, G.key)) })
      ] }),
      /* @__PURE__ */ m.jsxs("section", { className: "collection-card controls-card", "aria-label": "任务控制", children: [
        /* @__PURE__ */ m.jsx("div", { className: "control-row", children: E ? /* @__PURE__ */ m.jsxs(m.Fragment, { children: [
          /* @__PURE__ */ m.jsx("button", { type: "button", onClick: () => {
            E.onPause();
          }, disabled: !E.canPause || cl, children: "暂停" }),
          /* @__PURE__ */ m.jsx("button", { type: "button", onClick: () => {
            E.onResume();
          }, disabled: !E.canResume || cl, children: "继续" }),
          /* @__PURE__ */ m.jsx("button", { type: "button", className: "danger-control", onClick: () => {
            E.onStop();
          }, disabled: !E.canStop || cl, children: "停止" })
        ] }) : /* @__PURE__ */ m.jsxs(m.Fragment, { children: [
          /* @__PURE__ */ m.jsx("button", { type: "button", onClick: () => {
            Ra("pauseAndTakeOver");
          }, disabled: !Gt.pause || cl, children: "暂停并接管" }),
          /* @__PURE__ */ m.jsx("button", { type: "button", onClick: () => {
            Ra("rerunCurrent");
          }, disabled: !Gt.rerun || cl, children: "从当前人物重新执行" }),
          /* @__PURE__ */ m.jsx("button", { type: "button", className: "danger-control", onClick: () => {
            Ra("endTask");
          }, disabled: !Gt.end || cl, children: "结束任务" })
        ] }) }),
        H === "PAUSED" && !E && /* @__PURE__ */ m.jsx("p", { className: "control-hint", children: "右侧页面已交给你；重新执行会从当前人物的规范主页开始。" }),
        E && H === "PAUSED" && /* @__PURE__ */ m.jsx("p", { className: "control-hint", children: "已在当前动作边界暂停；点「继续」从断点接着采。" })
      ] }),
      E && /* @__PURE__ */ m.jsxs("section", { className: "collection-card log-card", "aria-labelledby": "log-title", children: [
        /* @__PURE__ */ m.jsxs("div", { className: "collection-card-heading", children: [
          /* @__PURE__ */ m.jsx(fi, { size: 15 }),
          /* @__PURE__ */ m.jsx("span", { children: "执行过程" })
        ] }),
        /* @__PURE__ */ m.jsx("h2", { id: "log-title", children: "执行日志" }),
        /* @__PURE__ */ m.jsx("div", { className: "execution-log", "aria-live": "polite", "aria-label": "执行日志列表", children: o.length === 0 ? /* @__PURE__ */ m.jsx("p", { className: "empty-state", children: "开始采集后，每一步都会显示在这里。" }) : o.slice(0, 12).map((G, Ze) => /* @__PURE__ */ m.jsxs("article", { className: "log-row", children: [
          /* @__PURE__ */ m.jsx("span", { className: "log-time", children: m1(G.at) }),
          /* @__PURE__ */ m.jsx("span", { className: "log-note", children: G.note ?? G.step ?? "—" }),
          /* @__PURE__ */ m.jsx("span", { className: "log-status", children: G.status ?? "" })
        ] }, `${G.at}-${Ze}`)) })
      ] }),
      /* @__PURE__ */ m.jsxs("section", { className: "collection-card recent-card", "aria-labelledby": "recent-title", children: [
        /* @__PURE__ */ m.jsxs("div", { className: "section-heading compact", children: [
          /* @__PURE__ */ m.jsxs("div", { children: [
            /* @__PURE__ */ m.jsxs("div", { className: "collection-card-heading", children: [
              /* @__PURE__ */ m.jsx(fi, { size: 15 }),
              /* @__PURE__ */ m.jsx("span", { children: "本次任务" })
            ] }),
            /* @__PURE__ */ m.jsx("h2", { id: "recent-title", children: "最近结果" })
          ] }),
          fl.length > 8 && /* @__PURE__ */ m.jsx("button", { type: "button", className: "view-all-button", onClick: () => Xe((G) => !G), children: Ma ? "收起" : `查看全部（${fl.length}）` })
        ] }),
        /* @__PURE__ */ m.jsx("div", { className: "recent-results", "aria-live": "polite", children: fl.length === 0 ? /* @__PURE__ */ m.jsx("p", { className: "empty-state", children: "完成采集后，结果会显示在这里。" }) : (Ma ? fl : fl.slice(0, 8)).map((G) => /* @__PURE__ */ m.jsxs("article", { className: "result-row", children: [
          /* @__PURE__ */ m.jsxs("div", { children: [
            /* @__PURE__ */ m.jsx("strong", { children: G.name }),
            /* @__PURE__ */ m.jsx("span", { children: G.company })
          ] }),
          /* @__PURE__ */ m.jsx("span", { className: "result-status", children: G.status })
        ] }, G.recordId)) })
      ] })
    ] })
  ] });
}
function d1({ account: f, avatarSrc: g }) {
  const E = f.avatarAvailable ? g(f) : null, [o, R] = tl.useState(!1);
  return tl.useEffect(() => {
    R(!1);
  }, [E]), !E || o ? /* @__PURE__ */ m.jsx("div", { className: "account-avatar-fallback", children: /* @__PURE__ */ m.jsx(wr, { size: 20 }) }) : /* @__PURE__ */ m.jsx(
    "img",
    {
      className: "account-avatar",
      src: E,
      alt: "当前登录账号头像",
      loading: "eager",
      onError: () => R(!0)
    }
  );
}
function r1({
  bridge: f,
  copy: g,
  onBeginLogin: E,
  onFocusBrowser: o,
  disabled: R = !1,
  unavailableNote: B,
  eyebrow: X = "领英 · 系统浏览器",
  headerSlot: al,
  statusLabel: U
}) {
  const T = Wr(f.status) ?? "UNPAIRED";
  return /* @__PURE__ */ m.jsxs("aside", { className: "guided-panel", "aria-label": "采集任务面板", children: [
    /* @__PURE__ */ m.jsxs("header", { className: "panel-header collection-header", children: [
      al,
      /* @__PURE__ */ m.jsxs("div", { className: "panel-header-title-row", children: [
        /* @__PURE__ */ m.jsxs("div", { children: [
          /* @__PURE__ */ m.jsx("span", { className: "eyebrow", children: X }),
          /* @__PURE__ */ m.jsx("h1", { children: "领英采集工作台" })
        ] }),
        /* @__PURE__ */ m.jsx("div", { className: "header-actions", children: /* @__PURE__ */ m.jsx("span", { className: "collection-status", children: U ?? Fh(T) }) })
      ] })
    ] }),
    /* @__PURE__ */ m.jsx("div", { className: "collection-panel-body login-assistant-body", children: /* @__PURE__ */ m.jsxs("section", { className: "collection-card task-card login-assistant-card", "aria-labelledby": "browser-login-title", children: [
      /* @__PURE__ */ m.jsxs("div", { className: "collection-card-heading", children: [
        /* @__PURE__ */ m.jsx(Gh, { size: 16 }),
        /* @__PURE__ */ m.jsx("span", { children: "登录助手" })
      ] }),
      /* @__PURE__ */ m.jsx("h2", { id: "browser-login-title", children: g.heading }),
      /* @__PURE__ */ m.jsx("p", { children: g.description }),
      /* @__PURE__ */ m.jsx("ol", { className: "login-steps", children: g.steps.map((V) => /* @__PURE__ */ m.jsx("li", { children: V }, V)) }),
      g.primaryLabel && /* @__PURE__ */ m.jsx("button", { type: "button", className: "start-collection-button", onClick: E, disabled: R, children: g.primaryLabel }),
      g.secondaryLabel && /* @__PURE__ */ m.jsx("button", { type: "button", className: "secondary-browser-button", onClick: o, disabled: R, children: g.secondaryLabel }),
      B && /* @__PURE__ */ m.jsx("p", { className: "readonly-note", children: B })
    ] }) })
  ] });
}
function m1(f) {
  const g = new Date(f);
  if (Number.isNaN(g.getTime())) return "--:--:--";
  const E = (o) => String(o).padStart(2, "0");
  return `${E(g.getHours())}:${E(g.getMinutes())}:${E(g.getSeconds())}`;
}
function Wr(f) {
  return typeof f == "string" && f.trim() !== "" ? f : null;
}
function oi(f) {
  return typeof f == "number" && Number.isFinite(f) && f >= 0 ? f : 0;
}
function h1(f) {
  const g = new Date(f);
  if (Number.isNaN(g.getTime())) return "时间未知";
  const E = (o) => String(o).padStart(2, "0");
  return `${E(g.getMonth() + 1)}/${E(g.getDate())} ${E(g.getHours())}:${E(g.getMinutes())}`;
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
function y1(f = globalThis) {
  const g = f.chrome?.runtime;
  return !g || typeof g.sendMessage != "function" ? null : (E) => g.sendMessage(E);
}
function v1(f) {
  if (!qe(f)) return Cf;
  const g = qe(f.counts) ? f.counts : {}, E = typeof f.status == "string" ? f.status : "IDLE";
  return {
    status: ["IDLE", "RUNNING", "PAUSED", "BLOCKED", "COMPLETED", "STOPPED"].includes(E) ? E : "IDLE",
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
      used: Ge(qe(f.quota) ? f.quota.used : 0),
      limit: Ge(qe(f.quota) ? f.quota.limit : 0)
    },
    records: (Array.isArray(f.records) ? f.records : []).filter(qe).map((o) => ({
      profileUrl: Wl(o.profileUrl) ?? "",
      fullName: Wl(o.fullName),
      headline: Wl(o.headline),
      currentTitle: Wl(o.currentTitle),
      currentCompany: Wl(o.currentCompany),
      location: Wl(o.location),
      presentConfirmed: o.presentConfirmed === !0,
      collectedAt: Wl(o.collectedAt)
    })),
    log: (Array.isArray(f.log) ? f.log : []).filter(qe).map((o) => ({
      at: Wl(o.at) ?? "",
      step: Wl(o.step),
      status: Wl(o.status),
      note: Wl(o.note)
    }))
  };
}
function p1(f) {
  const g = async (E) => {
    try {
      return v1(await f(E));
    } catch {
      return Cf;
    }
  };
  return {
    getState: () => g({ type: "AIVOYA_GET_STATE" }),
    start: (E, o) => g({ type: "AIVOYA_TASK_START", input: { targetCount: E, ...o ? { keyword: o } : {} } }),
    pause: () => g({ type: "AIVOYA_TASK_PAUSE" }),
    resume: () => g({ type: "AIVOYA_TASK_RESUME" }),
    stop: () => g({ type: "AIVOYA_TASK_STOP" })
  };
}
function g1(f, g = 1e3) {
  const [E, o] = tl.useState(Cf), R = tl.useRef(!0), B = tl.useCallback((X) => {
    R.current && o(X);
  }, []);
  return tl.useEffect(() => {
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
  }, [f, g, B]), { state: E, apply: B };
}
const b1 = {
  IDLE: "等待开始",
  RUNNING: "正在采集",
  PAUSED: "已暂停",
  BLOCKED: "需要人工处理",
  COMPLETED: "已完成",
  STOPPED: "已停止"
};
function S1(f) {
  return b1[f] ?? f;
}
function E1(f) {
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
    currentContact: f.currentProfileUrl ? { fullName: A1(f) ?? f.currentProfileUrl } : null,
    currentRecord: f.records.length > 0 ? x1(f.records[0]) : null,
    recentResults: f.records.map(T1),
    // COMPLETED/STOPPED（面板侧显示为 CANCELLED）不能落回 'START'：那会让已经跑完的
    // 任务重新显示「下一步：填写条件并开始」，和进度条 100%、计数已完成互相矛盾。
    // RESULTS_CONTEXT 是 view-model.ts 里已有的「查看采集结果」文案，直接复用。
    safeNextStep: f.status === "BLOCKED" ? "USER_REVIEW" : f.status === "RUNNING" ? "CONTINUE" : f.status === "COMPLETED" || f.status === "STOPPED" ? "RESULTS_CONTEXT" : "START"
  };
}
function A1(f) {
  return f.records.find((E) => E.profileUrl === f.currentProfileUrl)?.fullName ?? null;
}
function x1(f) {
  return {
    fullName: f.fullName ?? null,
    title: f.currentTitle ?? null,
    companyName: f.currentCompany ?? null,
    linkedinUrl: f.profileUrl,
    sourceUrl: f.profileUrl,
    collectedAt: f.collectedAt ?? null
  };
}
function T1(f) {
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
function qe(f) {
  return f !== null && typeof f == "object" && !Array.isArray(f);
}
function Wl(f) {
  return typeof f == "string" && f.trim() !== "" ? f : null;
}
function Ge(f) {
  return typeof f == "number" && Number.isFinite(f) && f >= 0 ? f : 0;
}
const Df = "aivoyaLayoutMode", di = "OVERLAY", z1 = {
  SIDE_PANEL: "方向一 · 浏览器原生侧边栏",
  OVERLAY: "方向二 · 悬浮层（不推页面）",
  FORCE_CSS: "方向三 · 推页面 + 强改 CSS（脆弱）",
  POPUP: "方向四 · 独立弹窗（可拖动缩放，不遮挡）"
}, N1 = ["SIDE_PANEL", "OVERLAY", "FORCE_CSS", "POPUP"];
function _1(f) {
  return typeof f == "string" && N1.includes(f);
}
function $r(f) {
  return f.chrome?.storage?.local ?? null;
}
let Fr = di;
async function Ir(f = globalThis) {
  const g = $r(f);
  if (!g) return Fr;
  try {
    const o = (await g.get(Df))?.[Df];
    return _1(o) ? o : di;
  } catch {
    return di;
  }
}
async function Pr(f, g = globalThis) {
  const E = $r(g);
  if (!E) {
    Fr = f;
    return;
  }
  try {
    await E.set({ [Df]: f });
  } catch {
  }
}
const O1 = {
  AUTHENTICATED: "已登录",
  LOGIN_REQUIRED: "等待登录",
  SECURITY_CHECK: "等待你完成安全验证",
  UNKNOWN: Jr
}, U1 = {
  AUTHENTICATED: "AUTHENTICATED",
  LOGIN_REQUIRED: "WAITING_FOR_LOGIN",
  SECURITY_CHECK: "SECURITY_CHECK",
  UNKNOWN: "UNKNOWN"
};
function M1(f = globalThis) {
  const g = f.AivoyaAuthState;
  if (!g || typeof g.observe != "function") return { status: "UNKNOWN", profileUrl: null };
  try {
    return g.observe(f.document, f.location.href, null);
  } catch {
    return { status: "UNKNOWN", profileUrl: null };
  }
}
function D1(f, g) {
  const o = f.status === "AUTHENTICATED" && f.account ? f.account : null;
  return {
    runtime: {
      schemaVersion: 3,
      updatedAt: g,
      executionMode: "BROWSER_BRIDGE",
      browser: {
        status: O1[f.status],
        currentUrl: f.profileUrl,
        needsHuman: f.status === "SECURITY_CHECK"
      },
      account: o ? {
        fullName: Fa(o.fullName),
        headline: Fa(o.headline),
        title: Fa(o.title),
        companyName: Fa(o.companyName),
        location: Fa(o.location),
        profileUrl: f.profileUrl,
        sourceUrl: f.profileUrl,
        observedAt: g,
        avatarUrl: Fa(o.avatarUrl),
        avatarAvailable: Fa(o.avatarUrl) !== null,
        avatarContentType: null
      } : null,
      browserBridge: {
        status: U1[f.status],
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
function Fa(f) {
  return typeof f == "string" && f.trim() !== "" ? f.trim() : null;
}
const R1 = 3e3, Vr = {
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
}, C1 = {
  LOGIN_REQUIRED: "等待你登录",
  SECURITY_CHECK: "等待你完成安全验证",
  UNKNOWN: "页面状态待确认"
};
function j1(f = window) {
  try {
    const g = new URL(f.location.href);
    if (!/^\/search\/results\/people\/?/u.test(g.pathname)) return null;
    const E = [], o = g.searchParams.get("keywords");
    o && E.push(`关键词「${o}」`);
    const R = g.searchParams.get("title");
    R && E.push(`职位「${R}」`);
    const B = g.searchParams.get("geoUrn") ?? g.searchParams.get("location");
    return B && E.push(`地区「${B}」`), E.length > 0 ? E.join(" · ") : "当前候选列表页（未识别到具体关键词）";
  } catch {
    return null;
  }
}
function H1({
  onCollapseChange: f,
  observe: g = M1,
  observeAsync: E,
  recheckIntervalMs: o = R1,
  collector: R,
  pollIntervalMs: B = 1e3,
  layoutMode: X,
  onLayoutModeChange: al
}) {
  const [U, T] = tl.useState(() => E ? { status: "UNKNOWN", profileUrl: null } : g()), [V, j] = tl.useState(() => (/* @__PURE__ */ new Date()).toISOString()), [ml, Xl] = tl.useState(!1), [Ll, El] = tl.useState(null), [Al, Yl] = tl.useState(di), Fl = X ?? Al;
  tl.useEffect(() => {
    if (X !== void 0) return;
    let w = !0;
    return Ir().then((b) => {
      w && Yl(b);
    }), () => {
      w = !1;
    };
  }, [X]);
  const Ml = tl.useCallback((w) => {
    if (al) {
      al(w);
      return;
    }
    Yl(w), Pr(w);
  }, [al]), _l = tl.useCallback(() => {
    if (E) {
      E().then((w) => {
        T(w), j((/* @__PURE__ */ new Date()).toISOString());
      });
      return;
    }
    T(g()), j((/* @__PURE__ */ new Date()).toISOString());
  }, [g, E]);
  tl.useEffect(() => {
    _l();
  }, [_l]), tl.useEffect(() => {
    const w = window.setInterval(_l, o);
    return () => window.clearInterval(w);
  }, [_l, o]), tl.useEffect(() => {
    const w = () => _l();
    return window.addEventListener("aivoya:route-change", w), () => window.removeEventListener("aivoya:route-change", w);
  }, [_l]);
  const Il = () => Xl((w) => {
    const b = !w;
    return f?.(b), b;
  }), fl = tl.useMemo(() => {
    if (R !== void 0) return R;
    const w = y1();
    return w ? p1(w) : null;
  }, [R]), { state: H, apply: xl } = g1(fl, B), at = tl.useMemo(() => fl ? {
    canStart: H.status !== "RUNNING" && H.status !== "PAUSED",
    canPause: H.status === "RUNNING",
    canResume: H.status === "PAUSED",
    canStop: H.status === "RUNNING" || H.status === "PAUSED",
    onStart: (w, b) => {
      const _ = b.trim();
      return El(_ ? `关键词「${_}」（自动搜索）` : j1()), fl.start(w, _).then(xl);
    },
    onPause: () => fl.pause().then(xl),
    onResume: () => fl.resume().then(xl),
    onStop: () => fl.stop().then(xl)
  } : null, [fl, H.status, xl]), Dt = D1(U, V), Dl = {
    ...Dt.runtime,
    ...E1(H)
  }, Tl = { ...Dt, runtime: Dl }, Ql = kr(Dl, { hasController: !1 }), et = /* @__PURE__ */ m.jsxs("div", { className: "panel-brand", children: [
    /* @__PURE__ */ m.jsx("span", { className: "panel-brand-mark", "aria-hidden": "true", children: "A" }),
    /* @__PURE__ */ m.jsx("span", { className: "panel-brand-name", children: "Aivoya" }),
    /* @__PURE__ */ m.jsxs("label", { className: "layout-mode-picker", children: [
      /* @__PURE__ */ m.jsx("span", { className: "sr-only", children: "布局方案" }),
      /* @__PURE__ */ m.jsx(
        "select",
        {
          "aria-label": "布局方案",
          value: Fl,
          onChange: (w) => Ml(w.target.value),
          children: Object.entries(z1).map(([w, b]) => /* @__PURE__ */ m.jsx("option", { value: w, children: b }, w))
        }
      )
    ] }),
    /* @__PURE__ */ m.jsx(
      "button",
      {
        type: "button",
        className: "panel-collapse",
        onClick: Il,
        title: "收起采集面板",
        "aria-label": "收起采集面板",
        children: /* @__PURE__ */ m.jsx(Qh, { size: 16 })
      }
    )
  ] });
  return ml ? /* @__PURE__ */ m.jsx("div", { className: "panel-shell collapsed", children: /* @__PURE__ */ m.jsxs(
    "button",
    {
      type: "button",
      className: "collapsed-tab",
      onClick: Il,
      title: "展开采集面板",
      "aria-label": "展开采集面板",
      "aria-expanded": !1,
      children: [
        /* @__PURE__ */ m.jsx("span", { className: "collapsed-tab-mark", "aria-hidden": "true", children: "A" }),
        /* @__PURE__ */ m.jsx(Vh, { size: 16 })
      ]
    }
  ) }) : /* @__PURE__ */ m.jsx("div", { className: "panel-shell", children: U.status === "AUTHENTICATED" ? /* @__PURE__ */ m.jsx(
    o1,
    {
      state: Tl,
      view: Ql,
      controller: null,
      liveControls: at,
      liveLog: H.log,
      statusLabelOverride: fl ? S1(H.status) : null,
      eyebrow: "领英 · 浏览器扩展",
      headerSlot: et,
      showFocusControls: !1,
      roundSearchLabel: Ll,
      readonlyNote: "采集控制器尚未接入；当前面板只读取本页公开信息，不执行任何操作。",
      avatarSrc: (w) => w.avatarUrl
    }
  ) : /* @__PURE__ */ m.jsx(
    r1,
    {
      bridge: Ql.bridge,
      copy: Vr[U.status] ?? Vr.UNKNOWN,
      statusLabel: C1[U.status],
      eyebrow: "领英 · 浏览器扩展",
      headerSlot: et,
      unavailableNote: "扩展不会代替你输入账号、点击登录或处理验证码。"
    }
  ) });
}
const L1 = ':host{--background: 43 41% 97%;--foreground: 38 14% 16%;--primary: 164 48% 14%;--secondary: 44 31% 93%;--muted-foreground: 40 12% 38%;--border: 43 28% 87%;--ring: 159 40% 25%;--radius: .75rem;--sand-50: #faf8f3;--sand-100: #f3f0e8;--sand-200: #e8e3d6;--sand-300: #d6cfc0;--sand-600: #6e6656;--sand-700: #544d42;--sand-800: #2e2a23;--pine-950: #071a15;--pine-900: #0c2620;--pine-800: #12332a;--pine-700: #164334;--pine-600: #265947;--pine-100: #edf4f0;--pine-50: #f0f6f2;--amber-500: #d98e2b;--amber-100: #fff4df;--amber-700: #79500f;--red-100: #fbefed;--red-700: #8b2f28;--font-display: "Sora", "Noto Sans SC", -apple-system, BlinkMacSystemFont, sans-serif;--font-sans: "Noto Sans SC", "Sora", -apple-system, BlinkMacSystemFont, sans-serif;--font-mono: "IBM Plex Mono", ui-monospace, monospace;all:initial;display:block;font-family:var(--font-sans);font-size:14px;line-height:normal;color:var(--sand-800);text-align:left;direction:ltr}*,*:before,*:after{box-sizing:border-box}button,input,select,textarea{font:inherit;color:inherit;margin:0}button{cursor:pointer}button:disabled{cursor:default}button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid rgba(217,142,43,.6);outline-offset:2px}h1,h2,p,ol,ul{margin:0}img{max-width:100%}.panel-shell{display:flex;flex-direction:column;width:100%;height:100%;overflow:hidden;background:var(--sand-50);border-right:1px solid var(--sand-300)}.panel-shell.collapsed{width:100%;height:100%}.collapsed-tab{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;width:100%;height:100%;border:0;color:#cdd9d2;background:var(--pine-950)}.collapsed-tab:hover{color:#f0f6f2;background:var(--pine-900)}.collapsed-tab-mark{display:grid;place-items:center;width:26px;height:26px;border-radius:9px;color:var(--pine-950);background:var(--amber-500);font:800 13px var(--font-display)}.guided-panel{display:grid;grid-template-rows:auto minmax(0,1fr);min-width:0;height:100%;background:#ffffff9e}.panel-header{display:flex;flex-direction:column;gap:10px;padding:16px 24px;border-bottom:1px solid var(--sand-200)}.panel-header-title-row{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;min-width:0}.panel-header-title-row>div{min-width:0;overflow:hidden}.eyebrow{display:block;overflow:hidden;color:var(--sand-600);font:600 10px var(--font-mono);letter-spacing:.12em;text-overflow:ellipsis;white-space:nowrap}.panel-header h1{margin-top:5px;overflow:hidden;color:var(--sand-800);font:700 20px var(--font-display);letter-spacing:-.02em;text-overflow:ellipsis;white-space:nowrap}.collection-status{flex:0 0 auto;padding:4px 10px;border:1px solid var(--sand-200);border-radius:999px;color:var(--pine-700);background:var(--pine-50);font-size:11px;white-space:nowrap;cursor:default}.collection-status.is-done{color:var(--pine-950);background:var(--pine-100);border-color:var(--pine-600);font-weight:650}.header-actions{display:flex;align-items:center;gap:7px}.focus-login,.focus-exit,.panel-collapse{padding:5px 8px;border:1px solid var(--sand-300);border-radius:8px;color:var(--pine-700);background:#fff;font-size:10px;font-weight:650;white-space:nowrap}.focus-exit{color:var(--red-700)}.panel-collapse{display:grid;place-items:center;padding:6px}.panel-brand{display:flex;align-items:center;gap:8px;width:100%}.panel-brand-mark{flex:0 0 auto;display:grid;place-items:center;width:26px;height:26px;border-radius:9px;color:var(--pine-950);background:var(--amber-500);font:800 13px var(--font-display)}.panel-brand-name{flex:0 0 auto;color:var(--sand-800);font:700 12px var(--font-display);letter-spacing:.02em}.layout-mode-picker{flex:1 1 auto;min-width:0;margin-left:auto}.layout-mode-picker select{width:100%;height:26px;padding:0 6px;border:1px solid var(--sand-300);border-radius:7px;color:var(--sand-700);background:var(--sand-50);font-size:10px}.collection-panel-body{min-height:0;overflow:auto;padding:22px 24px 24px}.collection-card{margin-bottom:14px;border:1px solid var(--sand-200);border-radius:14px;background:#fff;box-shadow:0 3px 14px #2e2a230a}.collection-card:last-child{margin-bottom:0}.collection-card-heading{display:flex;align-items:center;gap:7px;color:var(--pine-700);font-size:11px;font-weight:650;letter-spacing:.02em}.task-card{padding:16px}.task-card h2,.account-card h2,.recent-card h2{margin-top:7px;color:var(--sand-800);font:650 16px var(--font-display)}.task-card p{margin-top:5px;color:var(--sand-600);font-size:12px}progress{width:100%;height:6px;margin:14px 0 7px;border:0;border-radius:99px;overflow:hidden;background:var(--sand-200);-moz-appearance:none;appearance:none;-webkit-appearance:none}progress::-webkit-progress-bar{background:var(--sand-200)}progress::-webkit-progress-value{border-radius:99px;background:var(--pine-600)}.progress-meta{display:flex;justify-content:space-between;color:var(--sand-600);font:11px var(--font-mono)}.summary-grid{display:grid;grid-template-columns:repeat(3,1fr);margin-top:13px;border-top:1px solid var(--sand-200)}.summary-grid div{display:flex;flex-direction:column;gap:3px;padding:10px 8px 0}.summary-grid div:first-child{padding-left:0}.summary-grid div:last-child{padding-right:0}.summary-grid div+div{border-left:1px solid var(--sand-200)}.summary-grid strong{color:var(--pine-800);font:700 18px var(--font-display)}.summary-grid span{color:var(--sand-600);font-size:10px}.account-card{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr);gap:11px;align-items:start;padding:14px 15px}.account-avatar-fallback{display:grid;place-items:center;width:42px;height:42px;border:1px solid var(--pine-100);border-radius:13px;color:var(--pine-600);background:var(--pine-50)}.account-avatar{display:block;width:42px;height:42px;border:1px solid var(--sand-200);border-radius:13px;-o-object-fit:cover;object-fit:cover;background:var(--sand-100)}.account-copy{min-width:0;padding-right:50px}.account-copy h2{margin-top:5px;font-size:14px}.account-copy p{margin-top:3px;overflow:hidden;color:var(--sand-600);font-size:11px;line-height:1.45;text-overflow:ellipsis;white-space:nowrap}.account-observed{display:block;margin-top:5px;color:#8f8778;font-size:10px}.browser-state{position:absolute;top:13px;right:13px;padding:3px 8px;border:1px solid var(--sand-200);border-radius:999px;color:var(--sand-600);background:var(--sand-100);font-size:10px;white-space:nowrap}.human-alert{position:absolute;right:13px;bottom:11px;display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border:1px solid #ecd3a8;border-radius:999px;color:var(--amber-700);background:var(--amber-100);font-size:10px}.fields-card{overflow:hidden}.section-heading.compact{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:14px 15px 12px}.section-heading h2{margin-top:5px;color:var(--sand-800);font:650 15px var(--font-display)}.field-note{color:var(--sand-600);font-size:10px;white-space:nowrap}.field-list,.recent-results{border-top:1px solid var(--sand-200)}.field-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;padding:10px 15px;border-bottom:1px solid var(--sand-100)}.field-row:last-child{border-bottom:0}.field-content{min-width:0}.field-name{display:block;margin-bottom:3px;color:var(--sand-600);font-size:10px}.field-content strong{display:block;overflow:hidden;color:var(--sand-800);font-size:12px;font-weight:600;text-overflow:ellipsis;white-space:nowrap}.field-content strong.muted{color:#a9a190;font-weight:500}.field-meta{display:flex;flex-direction:column;align-items:flex-end;gap:4px}.field-meta small{max-width:110px;overflow:hidden;color:var(--sand-600);font-size:9px;text-overflow:ellipsis;white-space:nowrap}.field-status,.result-status{display:inline-flex;align-items:center;min-height:21px;padding:3px 7px;border:1px solid var(--sand-200);border-radius:999px;color:var(--sand-600);background:var(--sand-50);font-size:10px;white-space:nowrap}.recent-card{overflow:hidden}.view-all-button{padding:4px 9px;border:1px solid var(--sand-300);border-radius:999px;color:var(--pine-700);background:#fff;font-size:10px;font-weight:650;white-space:nowrap}.empty-state{padding:18px 15px;color:var(--sand-600);font-size:11px;line-height:1.65}.result-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 15px;border-bottom:1px solid var(--sand-100)}.result-row:last-child{border-bottom:0}.result-row div{min-width:0}.result-row strong,.result-row span{display:block}.result-row strong{overflow:hidden;font-size:12px;text-overflow:ellipsis;white-space:nowrap}.result-row div span{margin-top:3px;color:var(--sand-600);font-size:10px}.collection-form{display:grid;gap:11px}.collection-field{display:grid;gap:6px;color:var(--sand-700);font-size:11px;font-weight:650}.collection-field input,.collection-field select{width:100%;height:34px;padding:0 9px;border:1px solid var(--sand-300);border-radius:8px;color:var(--sand-800);background:var(--sand-50);font-size:12px;font-weight:400}.collection-field input:focus,.collection-field select:focus{border-color:var(--pine-600);outline:2px solid rgba(38,89,71,.15)}.collection-field-row{display:grid;grid-template-columns:1fr 1fr;gap:9px}.scope-fieldset{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin:0;padding:9px;border:1px solid var(--sand-200);border-radius:9px;color:var(--sand-700);font-size:11px}.scope-fieldset legend{padding:0 4px;color:var(--sand-600);font-size:10px}.scope-fieldset label{display:flex;align-items:center;gap:5px}.scope-fieldset input{accent-color:var(--pine-600)}.scope-fieldset label.scope-option-disabled{color:var(--sand-600)}.scope-full-note{grid-column:1 / -1;margin:0;color:var(--sand-700);font-size:11px;font-weight:400;line-height:1.6}.scope-option-badge{padding:1px 5px;border-radius:999px;color:var(--amber-700);background:var(--amber-100);font-size:9px;font-weight:650;white-space:nowrap}.round-search-label{margin-top:6px;color:var(--sand-600);font-size:10px;line-height:1.5}.start-collection-button{min-height:36px;border:0;border-radius:9px;color:#fff;background:var(--pine-600);font-size:12px;font-weight:700}.start-collection-button:disabled{opacity:.45}.readonly-note,.control-hint{color:var(--sand-600);font-size:10px;line-height:1.5}.focus-note{margin-bottom:12px;padding:10px 11px;border:1px solid var(--sand-200);border-radius:9px;color:var(--sand-600);background:var(--amber-100);font-size:10px;line-height:1.55}.task-status-card{padding:15px}.task-status-card h2{margin-top:7px;color:var(--sand-800);font:650 16px var(--font-display)}.current-action{margin-top:5px;color:var(--pine-700);font-size:11px}.safe-next-step{margin-top:5px;color:var(--sand-600);font-size:10px}.blocked-reason{margin-top:10px;padding:8px 9px;border-radius:8px;color:var(--red-700);background:var(--red-100);font-size:11px;line-height:1.5}.controls-card{padding:12px 15px}.control-row{display:grid;gap:7px}.control-row button{min-height:31px;padding:5px 9px;border:1px solid var(--sand-300);border-radius:8px;color:var(--pine-700);background:#fff;font-size:11px;font-weight:650}.control-row button:disabled{opacity:.42}.control-row .danger-control{color:var(--red-700)}.control-hint{margin-top:8px}.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}.login-assistant-body{display:flex;min-height:0}.login-assistant-card{width:100%;padding:22px 18px}.login-assistant-card h2{margin-top:14px;color:var(--sand-800);font:650 20px var(--font-display)}.login-assistant-card>p{margin-top:9px;color:var(--sand-600);font-size:12px;line-height:1.65}.login-steps{display:grid;gap:10px;margin:22px 0;padding-left:22px;color:var(--sand-700);font-size:12px;line-height:1.55}.secondary-browser-button{width:100%;margin-top:9px;padding:10px 12px;border:1px solid var(--sand-300);border-radius:10px;color:var(--pine-700);background:#fff;font-size:12px;font-weight:650}.secondary-browser-button:disabled{opacity:.45}@media(prefers-reduced-motion:reduce){*,*:before,*:after{transition-duration:.01ms!important}}.execution-log{border-top:1px solid var(--sand-200);max-height:208px;overflow-y:auto}.log-row{display:grid;grid-template-columns:58px 1fr auto;align-items:baseline;gap:8px;padding:7px 15px;border-bottom:1px solid var(--sand-100)}.log-row:last-child{border-bottom:0}.log-time{color:var(--sand-600);font-size:10px;font-variant-numeric:tabular-nums}.log-note{min-width:0;overflow:hidden;font-size:11px;line-height:1.5;text-overflow:ellipsis;white-space:nowrap}.log-status{color:var(--sand-600);font-size:10px;white-space:nowrap}', B1 = ["AUTHENTICATED", "LOGIN_REQUIRED", "SECURITY_CHECK", "UNKNOWN"];
function Y1(f) {
  return typeof f == "string" && B1.includes(f);
}
function q1(f) {
  if (typeof f != "object" || f === null) return !1;
  const g = f;
  return !(!Y1(g.status) || g.profileUrl !== null && typeof g.profileUrl != "string");
}
function l0(f = globalThis) {
  const g = f.chrome;
  return g?.tabs ? g : null;
}
const Gn = { status: "UNKNOWN", profileUrl: null };
async function G1(f = globalThis) {
  const g = l0(f);
  if (!g) return Gn;
  let E;
  try {
    const [o] = await g.tabs.query({ active: !0, currentWindow: !0 });
    if (E = o?.url?.startsWith("https://www.linkedin.com/") ? o : void 0, !E) {
      const [R] = await g.tabs.query({ url: "https://www.linkedin.com/*" });
      E = R;
    }
  } catch {
    return Gn;
  }
  if (!E?.id) return Gn;
  try {
    const o = await g.tabs.sendMessage(E.id, { type: "AIVOYA_AUTH_STATE_READ" });
    return q1(o) ? o : Gn;
  } catch {
    return Gn;
  }
}
function X1() {
  const f = document.getElementById("root");
  if (!f) return;
  const g = document.createElement("div");
  g.style.cssText = "position:fixed;inset:0;width:100%;height:100%", f.appendChild(g);
  const E = g.attachShadow({ mode: "open" }), o = document.createElement("style");
  o.textContent = L1;
  const R = document.createElement("div");
  R.id = "aivoya-sidepanel-root", R.style.height = "100%", E.append(o, R), Mh.createRoot(R).render(/* @__PURE__ */ m.jsx(
    H1,
    {
      observeAsync: () => G1(),
      layoutMode: t0.mode,
      onLayoutModeChange: (X) => {
        Pr(X);
      }
    }
  ));
}
function Q1() {
  const f = l0();
  f && (f.tabs.onActivated.addListener(() => {
    window.dispatchEvent(new CustomEvent("aivoya:route-change"));
  }), f.tabs.onUpdated.addListener((g, E) => {
    E.status === "complete" && window.dispatchEvent(new CustomEvent("aivoya:route-change"));
  }));
}
const t0 = { mode: "SIDE_PANEL" };
async function Z1() {
  t0.mode = await Ir(), X1(), Q1();
}
Z1();
export {
  G1 as observeActiveLinkedInTab
};
