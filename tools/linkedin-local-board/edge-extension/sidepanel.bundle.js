var Nf = { exports: {} }, qn = {};
var jd;
function Tm() {
  if (jd) return qn;
  jd = 1;
  var f = /* @__PURE__ */ Symbol.for("react.transitional.element"), p = /* @__PURE__ */ Symbol.for("react.fragment");
  function S(o, C, Y) {
    var Q = null;
    if (Y !== void 0 && (Q = "" + Y), C.key !== void 0 && (Q = "" + C.key), "key" in C) {
      Y = {};
      for (var el in C)
        el !== "key" && (Y[el] = C[el]);
    } else Y = C;
    return C = Y.ref, {
      $$typeof: f,
      type: o,
      key: Q,
      ref: C !== void 0 ? C : null,
      props: Y
    };
  }
  return qn.Fragment = p, qn.jsx = S, qn.jsxs = S, qn;
}
var Hd;
function zm() {
  return Hd || (Hd = 1, Nf.exports = Tm()), Nf.exports;
}
var h = zm(), _f = { exports: {} }, Gn = {}, Of = { exports: {} }, Uf = {};
var Ld;
function Nm() {
  return Ld || (Ld = 1, (function(f) {
    function p(E, _) {
      var q = E.length;
      E.push(_);
      l: for (; 0 < q; ) {
        var M = q - 1 >>> 1, W = E[M];
        if (0 < C(W, _))
          E[M] = _, E[q] = W, q = M;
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
        l: for (var M = 0, W = E.length, d = W >>> 1; M < d; ) {
          var N = 2 * (M + 1) - 1, O = E[N], R = N + 1, V = E[R];
          if (0 > C(O, q))
            R < W && 0 > C(V, O) ? (E[M] = V, E[R] = q, M = R) : (E[M] = O, E[N] = q, M = N);
          else if (R < W && 0 > C(V, q))
            E[M] = V, E[R] = q, M = R;
          else break l;
        }
      }
      return _;
    }
    function C(E, _) {
      var q = E.sortIndex - _.sortIndex;
      return q !== 0 ? q : E.id - _.id;
    }
    if (f.unstable_now = void 0, typeof performance == "object" && typeof performance.now == "function") {
      var Y = performance;
      f.unstable_now = function() {
        return Y.now();
      };
    } else {
      var Q = Date, el = Q.now();
      f.unstable_now = function() {
        return Q.now() - el;
      };
    }
    var U = [], T = [], Z = 1, L = null, rl = 3, Bl = !1, Cl = !1, Al = !1, bl = !1, Yl = typeof setTimeout == "function" ? setTimeout : null, Pl = typeof clearTimeout == "function" ? clearTimeout : null, Ol = typeof setImmediate < "u" ? setImmediate : null;
    function Xl(E) {
      for (var _ = S(T); _ !== null; ) {
        if (_.callback === null) o(T);
        else if (_.startTime <= E)
          o(T), _.sortIndex = _.expirationTime, p(U, _);
        else break;
        _ = S(T);
      }
    }
    function ot(E) {
      if (Al = !1, Xl(E), !Cl)
        if (S(U) !== null)
          Cl = !0, dl || (dl = !0, gl());
        else {
          var _ = S(T);
          _ !== null && Fl(ot, _.startTime - E);
        }
    }
    var dl = !1, X = -1, jl = 5, Hl = -1;
    function Ql() {
      return bl ? !0 : !(f.unstable_now() - Hl < jl);
    }
    function hl() {
      if (bl = !1, dl) {
        var E = f.unstable_now();
        Hl = E;
        var _ = !0;
        try {
          l: {
            Cl = !1, Al && (Al = !1, Pl(X), X = -1), Bl = !0;
            var q = rl;
            try {
              t: {
                for (Xl(E), L = S(U); L !== null && !(L.expirationTime > E && Ql()); ) {
                  var M = L.callback;
                  if (typeof M == "function") {
                    L.callback = null, rl = L.priorityLevel;
                    var W = M(
                      L.expirationTime <= E
                    );
                    if (E = f.unstable_now(), typeof W == "function") {
                      L.callback = W, Xl(E), _ = !0;
                      break t;
                    }
                    L === S(U) && o(U), Xl(E);
                  } else o(U);
                  L = S(U);
                }
                if (L !== null) _ = !0;
                else {
                  var d = S(T);
                  d !== null && Fl(
                    ot,
                    d.startTime - E
                  ), _ = !1;
                }
              }
              break l;
            } finally {
              L = null, rl = q, Bl = !1;
            }
            _ = void 0;
          }
        } finally {
          _ ? gl() : dl = !1;
        }
      }
    }
    var gl;
    if (typeof Ol == "function")
      gl = function() {
        Ol(hl);
      };
    else if (typeof MessageChannel < "u") {
      var $l = new MessageChannel(), at = $l.port2;
      $l.port1.onmessage = hl, gl = function() {
        at.postMessage(null);
      };
    } else
      gl = function() {
        Yl(hl, 0);
      };
    function Fl(E, _) {
      X = Yl(function() {
        E(f.unstable_now());
      }, _);
    }
    f.unstable_IdlePriority = 5, f.unstable_ImmediatePriority = 1, f.unstable_LowPriority = 4, f.unstable_NormalPriority = 3, f.unstable_Profiling = null, f.unstable_UserBlockingPriority = 2, f.unstable_cancelCallback = function(E) {
      E.callback = null;
    }, f.unstable_forceFrameRate = function(E) {
      0 > E || 125 < E ? console.error(
        "forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"
      ) : jl = 0 < E ? Math.floor(1e3 / E) : 5;
    }, f.unstable_getCurrentPriorityLevel = function() {
      return rl;
    }, f.unstable_next = function(E) {
      switch (rl) {
        case 1:
        case 2:
        case 3:
          var _ = 3;
          break;
        default:
          _ = rl;
      }
      var q = rl;
      rl = _;
      try {
        return E();
      } finally {
        rl = q;
      }
    }, f.unstable_requestPaint = function() {
      bl = !0;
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
      var q = rl;
      rl = E;
      try {
        return _();
      } finally {
        rl = q;
      }
    }, f.unstable_scheduleCallback = function(E, _, q) {
      var M = f.unstable_now();
      switch (typeof q == "object" && q !== null ? (q = q.delay, q = typeof q == "number" && 0 < q ? M + q : M) : q = M, E) {
        case 1:
          var W = -1;
          break;
        case 2:
          W = 250;
          break;
        case 5:
          W = 1073741823;
          break;
        case 4:
          W = 1e4;
          break;
        default:
          W = 5e3;
      }
      return W = q + W, E = {
        id: Z++,
        callback: _,
        priorityLevel: E,
        startTime: q,
        expirationTime: W,
        sortIndex: -1
      }, q > M ? (E.sortIndex = q, p(T, E), S(U) === null && E === S(T) && (Al ? (Pl(X), X = -1) : Al = !0, Fl(ot, q - M))) : (E.sortIndex = W, p(U, E), Cl || Bl || (Cl = !0, dl || (dl = !0, gl()))), E;
    }, f.unstable_shouldYield = Ql, f.unstable_wrapCallback = function(E) {
      var _ = rl;
      return function() {
        var q = rl;
        rl = _;
        try {
          return E.apply(this, arguments);
        } finally {
          rl = q;
        }
      };
    };
  })(Uf)), Uf;
}
var Bd;
function _m() {
  return Bd || (Bd = 1, Of.exports = Nm()), Of.exports;
}
var Df = { exports: {} }, K = {};
var Yd;
function Om() {
  if (Yd) return K;
  Yd = 1;
  var f = /* @__PURE__ */ Symbol.for("react.transitional.element"), p = /* @__PURE__ */ Symbol.for("react.portal"), S = /* @__PURE__ */ Symbol.for("react.fragment"), o = /* @__PURE__ */ Symbol.for("react.strict_mode"), C = /* @__PURE__ */ Symbol.for("react.profiler"), Y = /* @__PURE__ */ Symbol.for("react.consumer"), Q = /* @__PURE__ */ Symbol.for("react.context"), el = /* @__PURE__ */ Symbol.for("react.forward_ref"), U = /* @__PURE__ */ Symbol.for("react.suspense"), T = /* @__PURE__ */ Symbol.for("react.memo"), Z = /* @__PURE__ */ Symbol.for("react.lazy"), L = /* @__PURE__ */ Symbol.for("react.activity"), rl = Symbol.iterator;
  function Bl(d) {
    return d === null || typeof d != "object" ? null : (d = rl && d[rl] || d["@@iterator"], typeof d == "function" ? d : null);
  }
  var Cl = {
    isMounted: function() {
      return !1;
    },
    enqueueForceUpdate: function() {
    },
    enqueueReplaceState: function() {
    },
    enqueueSetState: function() {
    }
  }, Al = Object.assign, bl = {};
  function Yl(d, N, O) {
    this.props = d, this.context = N, this.refs = bl, this.updater = O || Cl;
  }
  Yl.prototype.isReactComponent = {}, Yl.prototype.setState = function(d, N) {
    if (typeof d != "object" && typeof d != "function" && d != null)
      throw Error(
        "takes an object of state variables to update or a function which returns an object of state variables."
      );
    this.updater.enqueueSetState(this, d, N, "setState");
  }, Yl.prototype.forceUpdate = function(d) {
    this.updater.enqueueForceUpdate(this, d, "forceUpdate");
  };
  function Pl() {
  }
  Pl.prototype = Yl.prototype;
  function Ol(d, N, O) {
    this.props = d, this.context = N, this.refs = bl, this.updater = O || Cl;
  }
  var Xl = Ol.prototype = new Pl();
  Xl.constructor = Ol, Al(Xl, Yl.prototype), Xl.isPureReactComponent = !0;
  var ot = Array.isArray;
  function dl() {
  }
  var X = { H: null, A: null, T: null, S: null }, jl = Object.prototype.hasOwnProperty;
  function Hl(d, N, O) {
    var R = O.ref;
    return {
      $$typeof: f,
      type: d,
      key: N,
      ref: R !== void 0 ? R : null,
      props: O
    };
  }
  function Ql(d, N) {
    return Hl(d.type, N, d.props);
  }
  function hl(d) {
    return typeof d == "object" && d !== null && d.$$typeof === f;
  }
  function gl(d) {
    var N = { "=": "=0", ":": "=2" };
    return "$" + d.replace(/[=:]/g, function(O) {
      return N[O];
    });
  }
  var $l = /\/+/g;
  function at(d, N) {
    return typeof d == "object" && d !== null && d.key != null ? gl("" + d.key) : N.toString(36);
  }
  function Fl(d) {
    switch (d.status) {
      case "fulfilled":
        return d.value;
      case "rejected":
        throw d.reason;
      default:
        switch (typeof d.status == "string" ? d.then(dl, dl) : (d.status = "pending", d.then(
          function(N) {
            d.status === "pending" && (d.status = "fulfilled", d.value = N);
          },
          function(N) {
            d.status === "pending" && (d.status = "rejected", d.reason = N);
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
  function E(d, N, O, R, V) {
    var k = typeof d;
    (k === "undefined" || k === "boolean") && (d = null);
    var al = !1;
    if (d === null) al = !0;
    else
      switch (k) {
        case "bigint":
        case "string":
        case "number":
          al = !0;
          break;
        case "object":
          switch (d.$$typeof) {
            case f:
            case p:
              al = !0;
              break;
            case Z:
              return al = d._init, E(
                al(d._payload),
                N,
                O,
                R,
                V
              );
          }
      }
    if (al)
      return V = V(d), al = R === "" ? "." + at(d, 0) : R, ot(V) ? (O = "", al != null && (O = al.replace($l, "$&/") + "/"), E(V, N, O, "", function(St) {
        return St;
      })) : V != null && (hl(V) && (V = Ql(
        V,
        O + (V.key == null || d && d.key === V.key ? "" : ("" + V.key).replace(
          $l,
          "$&/"
        ) + "/") + al
      )), N.push(V)), 1;
    al = 0;
    var Zl = R === "" ? "." : R + ":";
    if (ot(d))
      for (var cl = 0; cl < d.length; cl++)
        R = d[cl], k = Zl + at(R, cl), al += E(
          R,
          N,
          O,
          k,
          V
        );
    else if (cl = Bl(d), typeof cl == "function")
      for (d = cl.call(d), cl = 0; !(R = d.next()).done; )
        R = R.value, k = Zl + at(R, cl++), al += E(
          R,
          N,
          O,
          k,
          V
        );
    else if (k === "object") {
      if (typeof d.then == "function")
        return E(
          Fl(d),
          N,
          O,
          R,
          V
        );
      throw N = String(d), Error(
        "Objects are not valid as a React child (found: " + (N === "[object Object]" ? "object with keys {" + Object.keys(d).join(", ") + "}" : N) + "). If you meant to render a collection of children, use an array instead."
      );
    }
    return al;
  }
  function _(d, N, O) {
    if (d == null) return d;
    var R = [], V = 0;
    return E(d, R, "", "", function(k) {
      return N.call(O, k, V++);
    }), R;
  }
  function q(d) {
    if (d._status === -1) {
      var N = d._result;
      N = N(), N.then(
        function(O) {
          (d._status === 0 || d._status === -1) && (d._status = 1, d._result = O);
        },
        function(O) {
          (d._status === 0 || d._status === -1) && (d._status = 2, d._result = O);
        }
      ), d._status === -1 && (d._status = 0, d._result = N);
    }
    if (d._status === 1) return d._result.default;
    throw d._result;
  }
  var M = typeof reportError == "function" ? reportError : function(d) {
    if (typeof window == "object" && typeof window.ErrorEvent == "function") {
      var N = new window.ErrorEvent("error", {
        bubbles: !0,
        cancelable: !0,
        message: typeof d == "object" && d !== null && typeof d.message == "string" ? String(d.message) : String(d),
        error: d
      });
      if (!window.dispatchEvent(N)) return;
    } else if (typeof process == "object" && typeof process.emit == "function") {
      process.emit("uncaughtException", d);
      return;
    }
    console.error(d);
  }, W = {
    map: _,
    forEach: function(d, N, O) {
      _(
        d,
        function() {
          N.apply(this, arguments);
        },
        O
      );
    },
    count: function(d) {
      var N = 0;
      return _(d, function() {
        N++;
      }), N;
    },
    toArray: function(d) {
      return _(d, function(N) {
        return N;
      }) || [];
    },
    only: function(d) {
      if (!hl(d))
        throw Error(
          "React.Children.only expected to receive a single React element child."
        );
      return d;
    }
  };
  return K.Activity = L, K.Children = W, K.Component = Yl, K.Fragment = S, K.Profiler = C, K.PureComponent = Ol, K.StrictMode = o, K.Suspense = U, K.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE = X, K.__COMPILER_RUNTIME = {
    __proto__: null,
    c: function(d) {
      return X.H.useMemoCache(d);
    }
  }, K.cache = function(d) {
    return function() {
      return d.apply(null, arguments);
    };
  }, K.cacheSignal = function() {
    return null;
  }, K.cloneElement = function(d, N, O) {
    if (d == null)
      throw Error(
        "The argument must be a React element, but you passed " + d + "."
      );
    var R = Al({}, d.props), V = d.key;
    if (N != null)
      for (k in N.key !== void 0 && (V = "" + N.key), N)
        !jl.call(N, k) || k === "key" || k === "__self" || k === "__source" || k === "ref" && N.ref === void 0 || (R[k] = N[k]);
    var k = arguments.length - 2;
    if (k === 1) R.children = O;
    else if (1 < k) {
      for (var al = Array(k), Zl = 0; Zl < k; Zl++)
        al[Zl] = arguments[Zl + 2];
      R.children = al;
    }
    return Hl(d.type, V, R);
  }, K.createContext = function(d) {
    return d = {
      $$typeof: Q,
      _currentValue: d,
      _currentValue2: d,
      _threadCount: 0,
      Provider: null,
      Consumer: null
    }, d.Provider = d, d.Consumer = {
      $$typeof: Y,
      _context: d
    }, d;
  }, K.createElement = function(d, N, O) {
    var R, V = {}, k = null;
    if (N != null)
      for (R in N.key !== void 0 && (k = "" + N.key), N)
        jl.call(N, R) && R !== "key" && R !== "__self" && R !== "__source" && (V[R] = N[R]);
    var al = arguments.length - 2;
    if (al === 1) V.children = O;
    else if (1 < al) {
      for (var Zl = Array(al), cl = 0; cl < al; cl++)
        Zl[cl] = arguments[cl + 2];
      V.children = Zl;
    }
    if (d && d.defaultProps)
      for (R in al = d.defaultProps, al)
        V[R] === void 0 && (V[R] = al[R]);
    return Hl(d, k, V);
  }, K.createRef = function() {
    return { current: null };
  }, K.forwardRef = function(d) {
    return { $$typeof: el, render: d };
  }, K.isValidElement = hl, K.lazy = function(d) {
    return {
      $$typeof: Z,
      _payload: { _status: -1, _result: d },
      _init: q
    };
  }, K.memo = function(d, N) {
    return {
      $$typeof: T,
      type: d,
      compare: N === void 0 ? null : N
    };
  }, K.startTransition = function(d) {
    var N = X.T, O = {};
    X.T = O;
    try {
      var R = d(), V = X.S;
      V !== null && V(O, R), typeof R == "object" && R !== null && typeof R.then == "function" && R.then(dl, M);
    } catch (k) {
      M(k);
    } finally {
      N !== null && O.types !== null && (N.types = O.types), X.T = N;
    }
  }, K.unstable_useCacheRefresh = function() {
    return X.H.useCacheRefresh();
  }, K.use = function(d) {
    return X.H.use(d);
  }, K.useActionState = function(d, N, O) {
    return X.H.useActionState(d, N, O);
  }, K.useCallback = function(d, N) {
    return X.H.useCallback(d, N);
  }, K.useContext = function(d) {
    return X.H.useContext(d);
  }, K.useDebugValue = function() {
  }, K.useDeferredValue = function(d, N) {
    return X.H.useDeferredValue(d, N);
  }, K.useEffect = function(d, N) {
    return X.H.useEffect(d, N);
  }, K.useEffectEvent = function(d) {
    return X.H.useEffectEvent(d);
  }, K.useId = function() {
    return X.H.useId();
  }, K.useImperativeHandle = function(d, N, O) {
    return X.H.useImperativeHandle(d, N, O);
  }, K.useInsertionEffect = function(d, N) {
    return X.H.useInsertionEffect(d, N);
  }, K.useLayoutEffect = function(d, N) {
    return X.H.useLayoutEffect(d, N);
  }, K.useMemo = function(d, N) {
    return X.H.useMemo(d, N);
  }, K.useOptimistic = function(d, N) {
    return X.H.useOptimistic(d, N);
  }, K.useReducer = function(d, N, O) {
    return X.H.useReducer(d, N, O);
  }, K.useRef = function(d) {
    return X.H.useRef(d);
  }, K.useState = function(d) {
    return X.H.useState(d);
  }, K.useSyncExternalStore = function(d, N, O) {
    return X.H.useSyncExternalStore(
      d,
      N,
      O
    );
  }, K.useTransition = function() {
    return X.H.useTransition();
  }, K.version = "19.2.3", K;
}
var qd;
function jf() {
  return qd || (qd = 1, Df.exports = Om()), Df.exports;
}
var Mf = { exports: {} }, Il = {};
var Gd;
function Um() {
  if (Gd) return Il;
  Gd = 1;
  var f = jf();
  function p(U) {
    var T = "https://react.dev/errors/" + U;
    if (1 < arguments.length) {
      T += "?args[]=" + encodeURIComponent(arguments[1]);
      for (var Z = 2; Z < arguments.length; Z++)
        T += "&args[]=" + encodeURIComponent(arguments[Z]);
    }
    return "Minified React error #" + U + "; visit " + T + " for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";
  }
  function S() {
  }
  var o = {
    d: {
      f: S,
      r: function() {
        throw Error(p(522));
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
  }, C = /* @__PURE__ */ Symbol.for("react.portal");
  function Y(U, T, Z) {
    var L = 3 < arguments.length && arguments[3] !== void 0 ? arguments[3] : null;
    return {
      $$typeof: C,
      key: L == null ? null : "" + L,
      children: U,
      containerInfo: T,
      implementation: Z
    };
  }
  var Q = f.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  function el(U, T) {
    if (U === "font") return "";
    if (typeof T == "string")
      return T === "use-credentials" ? T : "";
  }
  return Il.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE = o, Il.createPortal = function(U, T) {
    var Z = 2 < arguments.length && arguments[2] !== void 0 ? arguments[2] : null;
    if (!T || T.nodeType !== 1 && T.nodeType !== 9 && T.nodeType !== 11)
      throw Error(p(299));
    return Y(U, T, null, Z);
  }, Il.flushSync = function(U) {
    var T = Q.T, Z = o.p;
    try {
      if (Q.T = null, o.p = 2, U) return U();
    } finally {
      Q.T = T, o.p = Z, o.d.f();
    }
  }, Il.preconnect = function(U, T) {
    typeof U == "string" && (T ? (T = T.crossOrigin, T = typeof T == "string" ? T === "use-credentials" ? T : "" : void 0) : T = null, o.d.C(U, T));
  }, Il.prefetchDNS = function(U) {
    typeof U == "string" && o.d.D(U);
  }, Il.preinit = function(U, T) {
    if (typeof U == "string" && T && typeof T.as == "string") {
      var Z = T.as, L = el(Z, T.crossOrigin), rl = typeof T.integrity == "string" ? T.integrity : void 0, Bl = typeof T.fetchPriority == "string" ? T.fetchPriority : void 0;
      Z === "style" ? o.d.S(
        U,
        typeof T.precedence == "string" ? T.precedence : void 0,
        {
          crossOrigin: L,
          integrity: rl,
          fetchPriority: Bl
        }
      ) : Z === "script" && o.d.X(U, {
        crossOrigin: L,
        integrity: rl,
        fetchPriority: Bl,
        nonce: typeof T.nonce == "string" ? T.nonce : void 0
      });
    }
  }, Il.preinitModule = function(U, T) {
    if (typeof U == "string")
      if (typeof T == "object" && T !== null) {
        if (T.as == null || T.as === "script") {
          var Z = el(
            T.as,
            T.crossOrigin
          );
          o.d.M(U, {
            crossOrigin: Z,
            integrity: typeof T.integrity == "string" ? T.integrity : void 0,
            nonce: typeof T.nonce == "string" ? T.nonce : void 0
          });
        }
      } else T == null && o.d.M(U);
  }, Il.preload = function(U, T) {
    if (typeof U == "string" && typeof T == "object" && T !== null && typeof T.as == "string") {
      var Z = T.as, L = el(Z, T.crossOrigin);
      o.d.L(U, Z, {
        crossOrigin: L,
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
  }, Il.preloadModule = function(U, T) {
    if (typeof U == "string")
      if (T) {
        var Z = el(T.as, T.crossOrigin);
        o.d.m(U, {
          as: typeof T.as == "string" && T.as !== "script" ? T.as : void 0,
          crossOrigin: Z,
          integrity: typeof T.integrity == "string" ? T.integrity : void 0
        });
      } else o.d.m(U);
  }, Il.requestFormReset = function(U) {
    o.d.r(U);
  }, Il.unstable_batchedUpdates = function(U, T) {
    return U(T);
  }, Il.useFormState = function(U, T, Z) {
    return Q.H.useFormState(U, T, Z);
  }, Il.useFormStatus = function() {
    return Q.H.useHostTransitionStatus();
  }, Il.version = "19.2.3", Il;
}
var Xd;
function Dm() {
  if (Xd) return Mf.exports;
  Xd = 1;
  function f() {
    if (!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ > "u" || typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE != "function"))
      try {
        __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(f);
      } catch (p) {
        console.error(p);
      }
  }
  return f(), Mf.exports = Um(), Mf.exports;
}
var Qd;
function Mm() {
  if (Qd) return Gn;
  Qd = 1;
  var f = _m(), p = jf(), S = Dm();
  function o(l) {
    var t = "https://react.dev/errors/" + l;
    if (1 < arguments.length) {
      t += "?args[]=" + encodeURIComponent(arguments[1]);
      for (var a = 2; a < arguments.length; a++)
        t += "&args[]=" + encodeURIComponent(arguments[a]);
    }
    return "Minified React error #" + l + "; visit " + t + " for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";
  }
  function C(l) {
    return !(!l || l.nodeType !== 1 && l.nodeType !== 9 && l.nodeType !== 11);
  }
  function Y(l) {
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
  function Q(l) {
    if (l.tag === 13) {
      var t = l.memoizedState;
      if (t === null && (l = l.alternate, l !== null && (t = l.memoizedState)), t !== null) return t.dehydrated;
    }
    return null;
  }
  function el(l) {
    if (l.tag === 31) {
      var t = l.memoizedState;
      if (t === null && (l = l.alternate, l !== null && (t = l.memoizedState)), t !== null) return t.dehydrated;
    }
    return null;
  }
  function U(l) {
    if (Y(l) !== l)
      throw Error(o(188));
  }
  function T(l) {
    var t = l.alternate;
    if (!t) {
      if (t = Y(l), t === null) throw Error(o(188));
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
  function Z(l) {
    var t = l.tag;
    if (t === 5 || t === 26 || t === 27 || t === 6) return l;
    for (l = l.child; l !== null; ) {
      if (t = Z(l), t !== null) return t;
      l = l.sibling;
    }
    return null;
  }
  var L = Object.assign, rl = /* @__PURE__ */ Symbol.for("react.element"), Bl = /* @__PURE__ */ Symbol.for("react.transitional.element"), Cl = /* @__PURE__ */ Symbol.for("react.portal"), Al = /* @__PURE__ */ Symbol.for("react.fragment"), bl = /* @__PURE__ */ Symbol.for("react.strict_mode"), Yl = /* @__PURE__ */ Symbol.for("react.profiler"), Pl = /* @__PURE__ */ Symbol.for("react.consumer"), Ol = /* @__PURE__ */ Symbol.for("react.context"), Xl = /* @__PURE__ */ Symbol.for("react.forward_ref"), ot = /* @__PURE__ */ Symbol.for("react.suspense"), dl = /* @__PURE__ */ Symbol.for("react.suspense_list"), X = /* @__PURE__ */ Symbol.for("react.memo"), jl = /* @__PURE__ */ Symbol.for("react.lazy"), Hl = /* @__PURE__ */ Symbol.for("react.activity"), Ql = /* @__PURE__ */ Symbol.for("react.memo_cache_sentinel"), hl = Symbol.iterator;
  function gl(l) {
    return l === null || typeof l != "object" ? null : (l = hl && l[hl] || l["@@iterator"], typeof l == "function" ? l : null);
  }
  var $l = /* @__PURE__ */ Symbol.for("react.client.reference");
  function at(l) {
    if (l == null) return null;
    if (typeof l == "function")
      return l.$$typeof === $l ? null : l.displayName || l.name || null;
    if (typeof l == "string") return l;
    switch (l) {
      case Al:
        return "Fragment";
      case Yl:
        return "Profiler";
      case bl:
        return "StrictMode";
      case ot:
        return "Suspense";
      case dl:
        return "SuspenseList";
      case Hl:
        return "Activity";
    }
    if (typeof l == "object")
      switch (l.$$typeof) {
        case Cl:
          return "Portal";
        case Ol:
          return l.displayName || "Context";
        case Pl:
          return (l._context.displayName || "Context") + ".Consumer";
        case Xl:
          var t = l.render;
          return l = l.displayName, l || (l = t.displayName || t.name || "", l = l !== "" ? "ForwardRef(" + l + ")" : "ForwardRef"), l;
        case X:
          return t = l.displayName || null, t !== null ? t : at(l.type) || "Memo";
        case jl:
          t = l._payload, l = l._init;
          try {
            return at(l(t));
          } catch {
          }
      }
    return null;
  }
  var Fl = Array.isArray, E = p.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE, _ = S.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE, q = {
    pending: !1,
    data: null,
    method: null,
    action: null
  }, M = [], W = -1;
  function d(l) {
    return { current: l };
  }
  function N(l) {
    0 > W || (l.current = M[W], M[W] = null, W--);
  }
  function O(l, t) {
    W++, M[W] = l.current, l.current = t;
  }
  var R = d(null), V = d(null), k = d(null), al = d(null);
  function Zl(l, t) {
    switch (O(k, t), O(V, l), O(R, null), t.nodeType) {
      case 9:
      case 11:
        l = (l = t.documentElement) && (l = l.namespaceURI) ? ed(l) : 0;
        break;
      default:
        if (l = t.tagName, t = t.namespaceURI)
          t = ed(t), l = nd(t, l);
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
    N(R), O(R, l);
  }
  function cl() {
    N(R), N(V), N(k);
  }
  function St(l) {
    l.memoizedState !== null && O(al, l);
    var t = R.current, a = nd(t, l.type);
    t !== a && (O(V, l), O(R, a));
  }
  function Ua(l) {
    V.current === l && (N(R), N(V)), al.current === l && (N(al), Hn._currentValue = q);
  }
  var Ge, Fa;
  function Mt(l) {
    if (Ge === void 0)
      try {
        throw Error();
      } catch (a) {
        var t = a.stack.trim().match(/\n( *(at )?)/);
        Ge = t && t[1] || "", Fa = -1 < a.stack.indexOf(`
    at`) ? " (<anonymous>)" : -1 < a.stack.indexOf("@") ? "@unknown:0:0" : "";
      }
    return `
` + Ge + l + Fa;
  }
  var Da = !1;
  function Ia(l, t) {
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
                } catch (b) {
                  var g = b;
                }
                Reflect.construct(l, [], z);
              } else {
                try {
                  z.call();
                } catch (b) {
                  g = b;
                }
                l.call(z.prototype);
              }
            } else {
              try {
                throw Error();
              } catch (b) {
                g = b;
              }
              (z = l()) && typeof z.catch == "function" && z.catch(function() {
              });
            }
          } catch (b) {
            if (b && g && typeof b.stack == "string")
              return [b.stack, g.stack];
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
      Da = !1, Error.prepareStackTrace = a;
    }
    return (a = l ? l.displayName || l.name : "") ? Mt(a) : "";
  }
  function Zn(l, t) {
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
        return Ia(l.type, !1);
      case 11:
        return Ia(l.type.render, !1);
      case 1:
        return Ia(l.type, !0);
      case 31:
        return Mt("Activity");
      default:
        return "";
    }
  }
  function Vn(l) {
    try {
      var t = "", a = null;
      do
        t += Zn(l, a), a = l, l = l.return;
      while (l);
      return t;
    } catch (e) {
      return `
Error generating stack: ` + e.message + `
` + e.stack;
    }
  }
  var Xe = Object.prototype.hasOwnProperty, Qe = f.unstable_scheduleCallback, qt = f.unstable_cancelCallback, di = f.unstable_shouldYield, Ze = f.unstable_requestPaint, H = f.unstable_now, Ve = f.unstable_getCurrentPriorityLevel, Kn = f.unstable_ImmediatePriority, Ke = f.unstable_UserBlockingPriority, Pa = f.unstable_NormalPriority, u0 = f.unstable_LowPriority, Lf = f.unstable_IdlePriority, i0 = f.log, c0 = f.unstable_setDisableYieldValue, we = null, rt = null;
  function na(l) {
    if (typeof i0 == "function" && c0(l), rt && typeof rt.setStrictMode == "function")
      try {
        rt.setStrictMode(we, l);
      } catch {
      }
  }
  var dt = Math.clz32 ? Math.clz32 : o0, f0 = Math.log, s0 = Math.LN2;
  function o0(l) {
    return l >>>= 0, l === 0 ? 32 : 31 - (f0(l) / s0 | 0) | 0;
  }
  var wn = 256, Jn = 262144, kn = 4194304;
  function Ma(l) {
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
    return c !== 0 ? (e = c & ~u, e !== 0 ? n = Ma(e) : (i &= c, i !== 0 ? n = Ma(i) : a || (a = c & ~l, a !== 0 && (n = Ma(a))))) : (c = e & ~u, c !== 0 ? n = Ma(c) : i !== 0 ? n = Ma(i) : a || (a = e & ~l, a !== 0 && (n = Ma(a)))), n === 0 ? 0 : t !== 0 && t !== n && (t & u) === 0 && (u = n & -n, a = t & -t, u >= a || u === 32 && (a & 4194048) !== 0) ? t : n;
  }
  function Je(l, t) {
    return (l.pendingLanes & ~(l.suspendedLanes & ~l.pingedLanes) & t) === 0;
  }
  function r0(l, t) {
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
  function Bf() {
    var l = kn;
    return kn <<= 1, (kn & 62914560) === 0 && (kn = 4194304), l;
  }
  function hi(l) {
    for (var t = [], a = 0; 31 > a; a++) t.push(l);
    return t;
  }
  function ke(l, t) {
    l.pendingLanes |= t, t !== 268435456 && (l.suspendedLanes = 0, l.pingedLanes = 0, l.warmLanes = 0);
  }
  function d0(l, t, a, e, n, u) {
    var i = l.pendingLanes;
    l.pendingLanes = a, l.suspendedLanes = 0, l.pingedLanes = 0, l.warmLanes = 0, l.expiredLanes &= a, l.entangledLanes &= a, l.errorRecoveryDisabledLanes &= a, l.shellSuspendCounter = 0;
    var c = l.entanglements, s = l.expirationTimes, y = l.hiddenUpdates;
    for (a = i & ~a; 0 < a; ) {
      var x = 31 - dt(a), z = 1 << x;
      c[x] = 0, s[x] = -1;
      var g = y[x];
      if (g !== null)
        for (y[x] = null, x = 0; x < g.length; x++) {
          var b = g[x];
          b !== null && (b.lane &= -536870913);
        }
      a &= ~z;
    }
    e !== 0 && Yf(l, e, 0), u !== 0 && n === 0 && l.tag !== 0 && (l.suspendedLanes |= u & ~(i & ~t));
  }
  function Yf(l, t, a) {
    l.pendingLanes |= t, l.suspendedLanes &= ~t;
    var e = 31 - dt(t);
    l.entangledLanes |= t, l.entanglements[e] = l.entanglements[e] | 1073741824 | a & 261930;
  }
  function qf(l, t) {
    var a = l.entangledLanes |= t;
    for (l = l.entanglements; a; ) {
      var e = 31 - dt(a), n = 1 << e;
      n & t | l[e] & t && (l[e] |= t), a &= ~n;
    }
  }
  function Gf(l, t) {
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
  function vi(l) {
    return l &= -l, 2 < l ? 8 < l ? (l & 134217727) !== 0 ? 32 : 268435456 : 8 : 2;
  }
  function Xf() {
    var l = _.p;
    return l !== 0 ? l : (l = window.event, l === void 0 ? 32 : _d(l.type));
  }
  function Qf(l, t) {
    var a = _.p;
    try {
      return _.p = l, t();
    } finally {
      _.p = a;
    }
  }
  var ua = Math.random().toString(36).slice(2), Vl = "__reactFiber$" + ua, et = "__reactProps$" + ua, le = "__reactContainer$" + ua, yi = "__reactEvents$" + ua, h0 = "__reactListeners$" + ua, m0 = "__reactHandles$" + ua, Zf = "__reactResources$" + ua, We = "__reactMarker$" + ua;
  function pi(l) {
    delete l[Vl], delete l[et], delete l[yi], delete l[h0], delete l[m0];
  }
  function te(l) {
    var t = l[Vl];
    if (t) return t;
    for (var a = l.parentNode; a; ) {
      if (t = a[le] || a[Vl]) {
        if (a = t.alternate, t.child !== null || a !== null && a.child !== null)
          for (l = rd(l); l !== null; ) {
            if (a = l[Vl]) return a;
            l = rd(l);
          }
        return t;
      }
      l = a, a = l.parentNode;
    }
    return null;
  }
  function ae(l) {
    if (l = l[Vl] || l[le]) {
      var t = l.tag;
      if (t === 5 || t === 6 || t === 13 || t === 31 || t === 26 || t === 27 || t === 3)
        return l;
    }
    return null;
  }
  function $e(l) {
    var t = l.tag;
    if (t === 5 || t === 26 || t === 27 || t === 6) return l.stateNode;
    throw Error(o(33));
  }
  function ee(l) {
    var t = l[Zf];
    return t || (t = l[Zf] = { hoistableStyles: /* @__PURE__ */ new Map(), hoistableScripts: /* @__PURE__ */ new Map() }), t;
  }
  function ql(l) {
    l[We] = !0;
  }
  var Vf = /* @__PURE__ */ new Set(), Kf = {};
  function Ra(l, t) {
    ne(l, t), ne(l + "Capture", t);
  }
  function ne(l, t) {
    for (Kf[l] = t, l = 0; l < t.length; l++)
      Vf.add(t[l]);
  }
  var v0 = RegExp(
    "^[:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD][:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]*$"
  ), wf = {}, Jf = {};
  function y0(l) {
    return Xe.call(Jf, l) ? !0 : Xe.call(wf, l) ? !1 : v0.test(l) ? Jf[l] = !0 : (wf[l] = !0, !1);
  }
  function $n(l, t, a) {
    if (y0(t))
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
  function kf(l) {
    var t = l.type;
    return (l = l.nodeName) && l.toLowerCase() === "input" && (t === "checkbox" || t === "radio");
  }
  function p0(l, t, a) {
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
  function gi(l) {
    if (!l._valueTracker) {
      var t = kf(l) ? "checked" : "value";
      l._valueTracker = p0(
        l,
        t,
        "" + l[t]
      );
    }
  }
  function Wf(l) {
    if (!l) return !1;
    var t = l._valueTracker;
    if (!t) return !0;
    var a = t.getValue(), e = "";
    return l && (e = kf(l) ? l.checked ? "true" : "false" : l.value), l = e, l !== a ? (t.setValue(l), !0) : !1;
  }
  function In(l) {
    if (l = l || (typeof document < "u" ? document : void 0), typeof l > "u") return null;
    try {
      return l.activeElement || l.body;
    } catch {
      return l.body;
    }
  }
  var g0 = /[\n"\\]/g;
  function xt(l) {
    return l.replace(
      g0,
      function(t) {
        return "\\" + t.charCodeAt(0).toString(16) + " ";
      }
    );
  }
  function bi(l, t, a, e, n, u, i, c) {
    l.name = "", i != null && typeof i != "function" && typeof i != "symbol" && typeof i != "boolean" ? l.type = i : l.removeAttribute("type"), t != null ? i === "number" ? (t === 0 && l.value === "" || l.value != t) && (l.value = "" + Et(t)) : l.value !== "" + Et(t) && (l.value = "" + Et(t)) : i !== "submit" && i !== "reset" || l.removeAttribute("value"), t != null ? Si(l, i, Et(t)) : a != null ? Si(l, i, Et(a)) : e != null && l.removeAttribute("value"), n == null && u != null && (l.defaultChecked = !!u), n != null && (l.checked = n && typeof n != "function" && typeof n != "symbol"), c != null && typeof c != "function" && typeof c != "symbol" && typeof c != "boolean" ? l.name = "" + Et(c) : l.removeAttribute("name");
  }
  function $f(l, t, a, e, n, u, i, c) {
    if (u != null && typeof u != "function" && typeof u != "symbol" && typeof u != "boolean" && (l.type = u), t != null || a != null) {
      if (!(u !== "submit" && u !== "reset" || t != null)) {
        gi(l);
        return;
      }
      a = a != null ? "" + Et(a) : "", t = t != null ? "" + Et(t) : a, c || t === l.value || (l.value = t), l.defaultValue = t;
    }
    e = e ?? n, e = typeof e != "function" && typeof e != "symbol" && !!e, l.checked = c ? l.checked : !!e, l.defaultChecked = !!e, i != null && typeof i != "function" && typeof i != "symbol" && typeof i != "boolean" && (l.name = i), gi(l);
  }
  function Si(l, t, a) {
    t === "number" && In(l.ownerDocument) === l || l.defaultValue === "" + a || (l.defaultValue = "" + a);
  }
  function ue(l, t, a, e) {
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
  function Ff(l, t, a) {
    if (t != null && (t = "" + Et(t), t !== l.value && (l.value = t), a == null)) {
      l.defaultValue !== t && (l.defaultValue = t);
      return;
    }
    l.defaultValue = a != null ? "" + Et(a) : "";
  }
  function If(l, t, a, e) {
    if (t == null) {
      if (e != null) {
        if (a != null) throw Error(o(92));
        if (Fl(e)) {
          if (1 < e.length) throw Error(o(93));
          e = e[0];
        }
        a = e;
      }
      a == null && (a = ""), t = a;
    }
    a = Et(t), l.defaultValue = a, e = l.textContent, e === a && e !== "" && e !== null && (l.value = e), gi(l);
  }
  function ie(l, t) {
    if (t) {
      var a = l.firstChild;
      if (a && a === l.lastChild && a.nodeType === 3) {
        a.nodeValue = t;
        return;
      }
    }
    l.textContent = t;
  }
  var b0 = new Set(
    "animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup boxOrdinalGroup columnCount columns flex flexGrow flexPositive flexShrink flexNegative flexOrder gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight lineClamp lineHeight opacity order orphans scale tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth MozAnimationIterationCount MozBoxFlex MozBoxFlexGroup MozLineClamp msAnimationIterationCount msFlex msZoom msFlexGrow msFlexNegative msFlexOrder msFlexPositive msFlexShrink msGridColumn msGridColumnSpan msGridRow msGridRowSpan WebkitAnimationIterationCount WebkitBoxFlex WebKitBoxFlexGroup WebkitBoxOrdinalGroup WebkitColumnCount WebkitColumns WebkitFlex WebkitFlexGrow WebkitFlexPositive WebkitFlexShrink WebkitLineClamp".split(
      " "
    )
  );
  function Pf(l, t, a) {
    var e = t.indexOf("--") === 0;
    a == null || typeof a == "boolean" || a === "" ? e ? l.setProperty(t, "") : t === "float" ? l.cssFloat = "" : l[t] = "" : e ? l.setProperty(t, a) : typeof a != "number" || a === 0 || b0.has(t) ? t === "float" ? l.cssFloat = a : l[t] = ("" + a).trim() : l[t] = a + "px";
  }
  function ls(l, t, a) {
    if (t != null && typeof t != "object")
      throw Error(o(62));
    if (l = l.style, a != null) {
      for (var e in a)
        !a.hasOwnProperty(e) || t != null && t.hasOwnProperty(e) || (e.indexOf("--") === 0 ? l.setProperty(e, "") : e === "float" ? l.cssFloat = "" : l[e] = "");
      for (var n in t)
        e = t[n], t.hasOwnProperty(n) && a[n] !== e && Pf(l, n, e);
    } else
      for (var u in t)
        t.hasOwnProperty(u) && Pf(l, u, t[u]);
  }
  function Ei(l) {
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
  var S0 = /* @__PURE__ */ new Map([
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
  ]), E0 = /^[\u0000-\u001F ]*j[\r\n\t]*a[\r\n\t]*v[\r\n\t]*a[\r\n\t]*s[\r\n\t]*c[\r\n\t]*r[\r\n\t]*i[\r\n\t]*p[\r\n\t]*t[\r\n\t]*:/i;
  function Pn(l) {
    return E0.test("" + l) ? "javascript:throw new Error('React has blocked a javascript: URL as a security precaution.')" : l;
  }
  function Xt() {
  }
  var xi = null;
  function Ai(l) {
    return l = l.target || l.srcElement || window, l.correspondingUseElement && (l = l.correspondingUseElement), l.nodeType === 3 ? l.parentNode : l;
  }
  var ce = null, fe = null;
  function ts(l) {
    var t = ae(l);
    if (t && (l = t.stateNode)) {
      var a = l[et] || null;
      l: switch (l = t.stateNode, t.type) {
        case "input":
          if (bi(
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
              'input[name="' + xt(
                "" + t
              ) + '"][type="radio"]'
            ), t = 0; t < a.length; t++) {
              var e = a[t];
              if (e !== l && e.form === l.form) {
                var n = e[et] || null;
                if (!n) throw Error(o(90));
                bi(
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
              e = a[t], e.form === l.form && Wf(e);
          }
          break l;
        case "textarea":
          Ff(l, a.value, a.defaultValue);
          break l;
        case "select":
          t = a.value, t != null && ue(l, !!a.multiple, t, !1);
      }
    }
  }
  var Ti = !1;
  function as(l, t, a) {
    if (Ti) return l(t, a);
    Ti = !0;
    try {
      var e = l(t);
      return e;
    } finally {
      if (Ti = !1, (ce !== null || fe !== null) && (Gu(), ce && (t = ce, l = fe, fe = ce = null, ts(t), l)))
        for (t = 0; t < l.length; t++) ts(l[t]);
    }
  }
  function Fe(l, t) {
    var a = l.stateNode;
    if (a === null) return null;
    var e = a[et] || null;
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
  var Qt = !(typeof window > "u" || typeof window.document > "u" || typeof window.document.createElement > "u"), zi = !1;
  if (Qt)
    try {
      var Ie = {};
      Object.defineProperty(Ie, "passive", {
        get: function() {
          zi = !0;
        }
      }), window.addEventListener("test", Ie, Ie), window.removeEventListener("test", Ie, Ie);
    } catch {
      zi = !1;
    }
  var ia = null, Ni = null, lu = null;
  function es() {
    if (lu) return lu;
    var l, t = Ni, a = t.length, e, n = "value" in ia ? ia.value : ia.textContent, u = n.length;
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
  function ns() {
    return !1;
  }
  function nt(l) {
    function t(a, e, n, u, i) {
      this._reactName = a, this._targetInst = n, this.type = e, this.nativeEvent = u, this.target = i, this.currentTarget = null;
      for (var c in l)
        l.hasOwnProperty(c) && (a = l[c], this[c] = a ? a(u) : u[c]);
      return this.isDefaultPrevented = (u.defaultPrevented != null ? u.defaultPrevented : u.returnValue === !1) ? au : ns, this.isPropagationStopped = ns, this;
    }
    return L(t.prototype, {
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
  var Ca = {
    eventPhase: 0,
    bubbles: 0,
    cancelable: 0,
    timeStamp: function(l) {
      return l.timeStamp || Date.now();
    },
    defaultPrevented: 0,
    isTrusted: 0
  }, eu = nt(Ca), Pe = L({}, Ca, { view: 0, detail: 0 }), x0 = nt(Pe), _i, Oi, ln, nu = L({}, Pe, {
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
    getModifierState: Di,
    button: 0,
    buttons: 0,
    relatedTarget: function(l) {
      return l.relatedTarget === void 0 ? l.fromElement === l.srcElement ? l.toElement : l.fromElement : l.relatedTarget;
    },
    movementX: function(l) {
      return "movementX" in l ? l.movementX : (l !== ln && (ln && l.type === "mousemove" ? (_i = l.screenX - ln.screenX, Oi = l.screenY - ln.screenY) : Oi = _i = 0, ln = l), _i);
    },
    movementY: function(l) {
      return "movementY" in l ? l.movementY : Oi;
    }
  }), us = nt(nu), A0 = L({}, nu, { dataTransfer: 0 }), T0 = nt(A0), z0 = L({}, Pe, { relatedTarget: 0 }), Ui = nt(z0), N0 = L({}, Ca, {
    animationName: 0,
    elapsedTime: 0,
    pseudoElement: 0
  }), _0 = nt(N0), O0 = L({}, Ca, {
    clipboardData: function(l) {
      return "clipboardData" in l ? l.clipboardData : window.clipboardData;
    }
  }), U0 = nt(O0), D0 = L({}, Ca, { data: 0 }), is = nt(D0), M0 = {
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
  }, R0 = {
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
  }, C0 = {
    Alt: "altKey",
    Control: "ctrlKey",
    Meta: "metaKey",
    Shift: "shiftKey"
  };
  function j0(l) {
    var t = this.nativeEvent;
    return t.getModifierState ? t.getModifierState(l) : (l = C0[l]) ? !!t[l] : !1;
  }
  function Di() {
    return j0;
  }
  var H0 = L({}, Pe, {
    key: function(l) {
      if (l.key) {
        var t = M0[l.key] || l.key;
        if (t !== "Unidentified") return t;
      }
      return l.type === "keypress" ? (l = tu(l), l === 13 ? "Enter" : String.fromCharCode(l)) : l.type === "keydown" || l.type === "keyup" ? R0[l.keyCode] || "Unidentified" : "";
    },
    code: 0,
    location: 0,
    ctrlKey: 0,
    shiftKey: 0,
    altKey: 0,
    metaKey: 0,
    repeat: 0,
    locale: 0,
    getModifierState: Di,
    charCode: function(l) {
      return l.type === "keypress" ? tu(l) : 0;
    },
    keyCode: function(l) {
      return l.type === "keydown" || l.type === "keyup" ? l.keyCode : 0;
    },
    which: function(l) {
      return l.type === "keypress" ? tu(l) : l.type === "keydown" || l.type === "keyup" ? l.keyCode : 0;
    }
  }), L0 = nt(H0), B0 = L({}, nu, {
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
  }), cs = nt(B0), Y0 = L({}, Pe, {
    touches: 0,
    targetTouches: 0,
    changedTouches: 0,
    altKey: 0,
    metaKey: 0,
    ctrlKey: 0,
    shiftKey: 0,
    getModifierState: Di
  }), q0 = nt(Y0), G0 = L({}, Ca, {
    propertyName: 0,
    elapsedTime: 0,
    pseudoElement: 0
  }), X0 = nt(G0), Q0 = L({}, nu, {
    deltaX: function(l) {
      return "deltaX" in l ? l.deltaX : "wheelDeltaX" in l ? -l.wheelDeltaX : 0;
    },
    deltaY: function(l) {
      return "deltaY" in l ? l.deltaY : "wheelDeltaY" in l ? -l.wheelDeltaY : "wheelDelta" in l ? -l.wheelDelta : 0;
    },
    deltaZ: 0,
    deltaMode: 0
  }), Z0 = nt(Q0), V0 = L({}, Ca, {
    newState: 0,
    oldState: 0
  }), K0 = nt(V0), w0 = [9, 13, 27, 32], Mi = Qt && "CompositionEvent" in window, tn = null;
  Qt && "documentMode" in document && (tn = document.documentMode);
  var J0 = Qt && "TextEvent" in window && !tn, fs = Qt && (!Mi || tn && 8 < tn && 11 >= tn), ss = " ", os = !1;
  function rs(l, t) {
    switch (l) {
      case "keyup":
        return w0.indexOf(t.keyCode) !== -1;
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
  var se = !1;
  function k0(l, t) {
    switch (l) {
      case "compositionend":
        return ds(t);
      case "keypress":
        return t.which !== 32 ? null : (os = !0, ss);
      case "textInput":
        return l = t.data, l === ss && os ? null : l;
      default:
        return null;
    }
  }
  function W0(l, t) {
    if (se)
      return l === "compositionend" || !Mi && rs(l, t) ? (l = es(), lu = Ni = ia = null, se = !1, l) : null;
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
        return fs && t.locale !== "ko" ? null : t.data;
      default:
        return null;
    }
  }
  var $0 = {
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
  function hs(l) {
    var t = l && l.nodeName && l.nodeName.toLowerCase();
    return t === "input" ? !!$0[l.type] : t === "textarea";
  }
  function ms(l, t, a, e) {
    ce ? fe ? fe.push(e) : fe = [e] : ce = e, t = Ju(t, "onChange"), 0 < t.length && (a = new eu(
      "onChange",
      "change",
      null,
      a,
      e
    ), l.push({ event: a, listeners: t }));
  }
  var an = null, en = null;
  function F0(l) {
    Fr(l, 0);
  }
  function uu(l) {
    var t = $e(l);
    if (Wf(t)) return l;
  }
  function vs(l, t) {
    if (l === "change") return t;
  }
  var ys = !1;
  if (Qt) {
    var Ri;
    if (Qt) {
      var Ci = "oninput" in document;
      if (!Ci) {
        var ps = document.createElement("div");
        ps.setAttribute("oninput", "return;"), Ci = typeof ps.oninput == "function";
      }
      Ri = Ci;
    } else Ri = !1;
    ys = Ri && (!document.documentMode || 9 < document.documentMode);
  }
  function gs() {
    an && (an.detachEvent("onpropertychange", bs), en = an = null);
  }
  function bs(l) {
    if (l.propertyName === "value" && uu(en)) {
      var t = [];
      ms(
        t,
        en,
        l,
        Ai(l)
      ), as(F0, t);
    }
  }
  function I0(l, t, a) {
    l === "focusin" ? (gs(), an = t, en = a, an.attachEvent("onpropertychange", bs)) : l === "focusout" && gs();
  }
  function P0(l) {
    if (l === "selectionchange" || l === "keyup" || l === "keydown")
      return uu(en);
  }
  function lh(l, t) {
    if (l === "click") return uu(t);
  }
  function th(l, t) {
    if (l === "input" || l === "change")
      return uu(t);
  }
  function ah(l, t) {
    return l === t && (l !== 0 || 1 / l === 1 / t) || l !== l && t !== t;
  }
  var ht = typeof Object.is == "function" ? Object.is : ah;
  function nn(l, t) {
    if (ht(l, t)) return !0;
    if (typeof l != "object" || l === null || typeof t != "object" || t === null)
      return !1;
    var a = Object.keys(l), e = Object.keys(t);
    if (a.length !== e.length) return !1;
    for (e = 0; e < a.length; e++) {
      var n = a[e];
      if (!Xe.call(t, n) || !ht(l[n], t[n]))
        return !1;
    }
    return !0;
  }
  function Ss(l) {
    for (; l && l.firstChild; ) l = l.firstChild;
    return l;
  }
  function Es(l, t) {
    var a = Ss(l);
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
      a = Ss(a);
    }
  }
  function xs(l, t) {
    return l && t ? l === t ? !0 : l && l.nodeType === 3 ? !1 : t && t.nodeType === 3 ? xs(l, t.parentNode) : "contains" in l ? l.contains(t) : l.compareDocumentPosition ? !!(l.compareDocumentPosition(t) & 16) : !1 : !1;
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
  function ji(l) {
    var t = l && l.nodeName && l.nodeName.toLowerCase();
    return t && (t === "input" && (l.type === "text" || l.type === "search" || l.type === "tel" || l.type === "url" || l.type === "password") || t === "textarea" || l.contentEditable === "true");
  }
  var eh = Qt && "documentMode" in document && 11 >= document.documentMode, oe = null, Hi = null, un = null, Li = !1;
  function Ts(l, t, a) {
    var e = a.window === a ? a.document : a.nodeType === 9 ? a : a.ownerDocument;
    Li || oe == null || oe !== In(e) || (e = oe, "selectionStart" in e && ji(e) ? e = { start: e.selectionStart, end: e.selectionEnd } : (e = (e.ownerDocument && e.ownerDocument.defaultView || window).getSelection(), e = {
      anchorNode: e.anchorNode,
      anchorOffset: e.anchorOffset,
      focusNode: e.focusNode,
      focusOffset: e.focusOffset
    }), un && nn(un, e) || (un = e, e = Ju(Hi, "onSelect"), 0 < e.length && (t = new eu(
      "onSelect",
      "select",
      null,
      t,
      a
    ), l.push({ event: t, listeners: e }), t.target = oe)));
  }
  function ja(l, t) {
    var a = {};
    return a[l.toLowerCase()] = t.toLowerCase(), a["Webkit" + l] = "webkit" + t, a["Moz" + l] = "moz" + t, a;
  }
  var re = {
    animationend: ja("Animation", "AnimationEnd"),
    animationiteration: ja("Animation", "AnimationIteration"),
    animationstart: ja("Animation", "AnimationStart"),
    transitionrun: ja("Transition", "TransitionRun"),
    transitionstart: ja("Transition", "TransitionStart"),
    transitioncancel: ja("Transition", "TransitionCancel"),
    transitionend: ja("Transition", "TransitionEnd")
  }, Bi = {}, zs = {};
  Qt && (zs = document.createElement("div").style, "AnimationEvent" in window || (delete re.animationend.animation, delete re.animationiteration.animation, delete re.animationstart.animation), "TransitionEvent" in window || delete re.transitionend.transition);
  function Ha(l) {
    if (Bi[l]) return Bi[l];
    if (!re[l]) return l;
    var t = re[l], a;
    for (a in t)
      if (t.hasOwnProperty(a) && a in zs)
        return Bi[l] = t[a];
    return l;
  }
  var Ns = Ha("animationend"), _s = Ha("animationiteration"), Os = Ha("animationstart"), nh = Ha("transitionrun"), uh = Ha("transitionstart"), ih = Ha("transitioncancel"), Us = Ha("transitionend"), Ds = /* @__PURE__ */ new Map(), Yi = "abort auxClick beforeToggle cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(
    " "
  );
  Yi.push("scrollEnd");
  function Rt(l, t) {
    Ds.set(l, t), Ra(t, [l]);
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
  }, At = [], de = 0, qi = 0;
  function cu() {
    for (var l = de, t = qi = de = 0; t < l; ) {
      var a = At[t];
      At[t++] = null;
      var e = At[t];
      At[t++] = null;
      var n = At[t];
      At[t++] = null;
      var u = At[t];
      if (At[t++] = null, e !== null && n !== null) {
        var i = e.pending;
        i === null ? n.next = n : (n.next = i.next, i.next = n), e.pending = n;
      }
      u !== 0 && Ms(a, n, u);
    }
  }
  function fu(l, t, a, e) {
    At[de++] = l, At[de++] = t, At[de++] = a, At[de++] = e, qi |= e, l.lanes |= e, l = l.alternate, l !== null && (l.lanes |= e);
  }
  function Gi(l, t, a, e) {
    return fu(l, t, a, e), su(l);
  }
  function La(l, t) {
    return fu(l, null, null, t), su(l);
  }
  function Ms(l, t, a) {
    l.lanes |= a;
    var e = l.alternate;
    e !== null && (e.lanes |= a);
    for (var n = !1, u = l.return; u !== null; )
      u.childLanes |= a, e = u.alternate, e !== null && (e.childLanes |= a), u.tag === 22 && (l = u.stateNode, l === null || l._visibility & 1 || (n = !0)), l = u, u = u.return;
    return l.tag === 3 ? (u = l.stateNode, n && t !== null && (n = 31 - dt(a), l = u.hiddenUpdates, e = l[n], e === null ? l[n] = [t] : e.push(t), t.lane = a | 536870912), u) : null;
  }
  function su(l) {
    if (50 < On)
      throw On = 0, Wc = null, Error(o(185));
    for (var t = l.return; t !== null; )
      l = t, t = l.return;
    return l.tag === 3 ? l.stateNode : null;
  }
  var he = {};
  function ch(l, t, a, e) {
    this.tag = l, this.key = a, this.sibling = this.child = this.return = this.stateNode = this.type = this.elementType = null, this.index = 0, this.refCleanup = this.ref = null, this.pendingProps = t, this.dependencies = this.memoizedState = this.updateQueue = this.memoizedProps = null, this.mode = e, this.subtreeFlags = this.flags = 0, this.deletions = null, this.childLanes = this.lanes = 0, this.alternate = null;
  }
  function mt(l, t, a, e) {
    return new ch(l, t, a, e);
  }
  function Xi(l) {
    return l = l.prototype, !(!l || !l.isReactComponent);
  }
  function Zt(l, t) {
    var a = l.alternate;
    return a === null ? (a = mt(
      l.tag,
      t,
      l.key,
      l.mode
    ), a.elementType = l.elementType, a.type = l.type, a.stateNode = l.stateNode, a.alternate = l, l.alternate = a) : (a.pendingProps = t, a.type = l.type, a.flags = 0, a.subtreeFlags = 0, a.deletions = null), a.flags = l.flags & 65011712, a.childLanes = l.childLanes, a.lanes = l.lanes, a.child = l.child, a.memoizedProps = l.memoizedProps, a.memoizedState = l.memoizedState, a.updateQueue = l.updateQueue, t = l.dependencies, a.dependencies = t === null ? null : { lanes: t.lanes, firstContext: t.firstContext }, a.sibling = l.sibling, a.index = l.index, a.ref = l.ref, a.refCleanup = l.refCleanup, a;
  }
  function Rs(l, t) {
    l.flags &= 65011714;
    var a = l.alternate;
    return a === null ? (l.childLanes = 0, l.lanes = t, l.child = null, l.subtreeFlags = 0, l.memoizedProps = null, l.memoizedState = null, l.updateQueue = null, l.dependencies = null, l.stateNode = null) : (l.childLanes = a.childLanes, l.lanes = a.lanes, l.child = a.child, l.subtreeFlags = 0, l.deletions = null, l.memoizedProps = a.memoizedProps, l.memoizedState = a.memoizedState, l.updateQueue = a.updateQueue, l.type = a.type, t = a.dependencies, l.dependencies = t === null ? null : {
      lanes: t.lanes,
      firstContext: t.firstContext
    }), l;
  }
  function ou(l, t, a, e, n, u) {
    var i = 0;
    if (e = l, typeof l == "function") Xi(l) && (i = 1);
    else if (typeof l == "string")
      i = dm(
        l,
        a,
        R.current
      ) ? 26 : l === "html" || l === "head" || l === "body" ? 27 : 5;
    else
      l: switch (l) {
        case Hl:
          return l = mt(31, a, t, n), l.elementType = Hl, l.lanes = u, l;
        case Al:
          return Ba(a.children, n, u, t);
        case bl:
          i = 8, n |= 24;
          break;
        case Yl:
          return l = mt(12, a, t, n | 2), l.elementType = Yl, l.lanes = u, l;
        case ot:
          return l = mt(13, a, t, n), l.elementType = ot, l.lanes = u, l;
        case dl:
          return l = mt(19, a, t, n), l.elementType = dl, l.lanes = u, l;
        default:
          if (typeof l == "object" && l !== null)
            switch (l.$$typeof) {
              case Ol:
                i = 10;
                break l;
              case Pl:
                i = 9;
                break l;
              case Xl:
                i = 11;
                break l;
              case X:
                i = 14;
                break l;
              case jl:
                i = 16, e = null;
                break l;
            }
          i = 29, a = Error(
            o(130, l === null ? "null" : typeof l, "")
          ), e = null;
      }
    return t = mt(i, a, t, n), t.elementType = l, t.type = e, t.lanes = u, t;
  }
  function Ba(l, t, a, e) {
    return l = mt(7, l, e, t), l.lanes = a, l;
  }
  function Qi(l, t, a) {
    return l = mt(6, l, null, t), l.lanes = a, l;
  }
  function Cs(l) {
    var t = mt(18, null, null, 0);
    return t.stateNode = l, t;
  }
  function Zi(l, t, a) {
    return t = mt(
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
  var js = /* @__PURE__ */ new WeakMap();
  function Tt(l, t) {
    if (typeof l == "object" && l !== null) {
      var a = js.get(l);
      return a !== void 0 ? a : (t = {
        value: l,
        source: t,
        stack: Vn(t)
      }, js.set(l, t), t);
    }
    return {
      value: l,
      source: t,
      stack: Vn(t)
    };
  }
  var me = [], ve = 0, ru = null, cn = 0, zt = [], Nt = 0, ca = null, Ht = 1, Lt = "";
  function Vt(l, t) {
    me[ve++] = cn, me[ve++] = ru, ru = l, cn = t;
  }
  function Hs(l, t, a) {
    zt[Nt++] = Ht, zt[Nt++] = Lt, zt[Nt++] = ca, ca = l;
    var e = Ht;
    l = Lt;
    var n = 32 - dt(e) - 1;
    e &= ~(1 << n), a += 1;
    var u = 32 - dt(t) + n;
    if (30 < u) {
      var i = n - n % 5;
      u = (e & (1 << i) - 1).toString(32), e >>= i, n -= i, Ht = 1 << 32 - dt(t) + n | a << n | e, Lt = u + l;
    } else
      Ht = 1 << u | a << n | e, Lt = l;
  }
  function Vi(l) {
    l.return !== null && (Vt(l, 1), Hs(l, 1, 0));
  }
  function Ki(l) {
    for (; l === ru; )
      ru = me[--ve], me[ve] = null, cn = me[--ve], me[ve] = null;
    for (; l === ca; )
      ca = zt[--Nt], zt[Nt] = null, Lt = zt[--Nt], zt[Nt] = null, Ht = zt[--Nt], zt[Nt] = null;
  }
  function Ls(l, t) {
    zt[Nt++] = Ht, zt[Nt++] = Lt, zt[Nt++] = ca, Ht = t.id, Lt = t.overflow, ca = l;
  }
  var Kl = null, Sl = null, ll = !1, fa = null, _t = !1, wi = Error(o(519));
  function sa(l) {
    var t = Error(
      o(
        418,
        1 < arguments.length && arguments[1] !== void 0 && arguments[1] ? "text" : "HTML",
        ""
      )
    );
    throw fn(Tt(t, l)), wi;
  }
  function Bs(l) {
    var t = l.stateNode, a = l.type, e = l.memoizedProps;
    switch (t[Vl] = l, t[et] = e, a) {
      case "dialog":
        F("cancel", t), F("close", t);
        break;
      case "iframe":
      case "object":
      case "embed":
        F("load", t);
        break;
      case "video":
      case "audio":
        for (a = 0; a < Dn.length; a++)
          F(Dn[a], t);
        break;
      case "source":
        F("error", t);
        break;
      case "img":
      case "image":
      case "link":
        F("error", t), F("load", t);
        break;
      case "details":
        F("toggle", t);
        break;
      case "input":
        F("invalid", t), $f(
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
        F("invalid", t);
        break;
      case "textarea":
        F("invalid", t), If(t, e.value, e.defaultValue, e.children);
    }
    a = e.children, typeof a != "string" && typeof a != "number" && typeof a != "bigint" || t.textContent === "" + a || e.suppressHydrationWarning === !0 || td(t.textContent, a) ? (e.popover != null && (F("beforetoggle", t), F("toggle", t)), e.onScroll != null && F("scroll", t), e.onScrollEnd != null && F("scrollend", t), e.onClick != null && (t.onclick = Xt), t = !0) : t = !1, t || sa(l, !0);
  }
  function Ys(l) {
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
  function ye(l) {
    if (l !== Kl) return !1;
    if (!ll) return Ys(l), ll = !0, !1;
    var t = l.tag, a;
    if ((a = t !== 3 && t !== 27) && ((a = t === 5) && (a = l.type, a = !(a !== "form" && a !== "button") || rf(l.type, l.memoizedProps)), a = !a), a && Sl && sa(l), Ys(l), t === 13) {
      if (l = l.memoizedState, l = l !== null ? l.dehydrated : null, !l) throw Error(o(317));
      Sl = od(l);
    } else if (t === 31) {
      if (l = l.memoizedState, l = l !== null ? l.dehydrated : null, !l) throw Error(o(317));
      Sl = od(l);
    } else
      t === 27 ? (t = Sl, Aa(l.type) ? (l = yf, yf = null, Sl = l) : Sl = t) : Sl = Kl ? Ut(l.stateNode.nextSibling) : null;
    return !0;
  }
  function Ya() {
    Sl = Kl = null, ll = !1;
  }
  function Ji() {
    var l = fa;
    return l !== null && (ft === null ? ft = l : ft.push.apply(
      ft,
      l
    ), fa = null), l;
  }
  function fn(l) {
    fa === null ? fa = [l] : fa.push(l);
  }
  var ki = d(null), qa = null, Kt = null;
  function oa(l, t, a) {
    O(ki, t._currentValue), t._currentValue = a;
  }
  function wt(l) {
    l._currentValue = ki.current, N(ki);
  }
  function Wi(l, t, a) {
    for (; l !== null; ) {
      var e = l.alternate;
      if ((l.childLanes & t) !== t ? (l.childLanes |= t, e !== null && (e.childLanes |= t)) : e !== null && (e.childLanes & t) !== t && (e.childLanes |= t), l === a) break;
      l = l.return;
    }
  }
  function $i(l, t, a, e) {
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
              u.lanes |= a, c = u.alternate, c !== null && (c.lanes |= a), Wi(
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
        i.lanes |= a, u = i.alternate, u !== null && (u.lanes |= a), Wi(i, a, l), i = null;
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
  function pe(l, t, a, e) {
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
          ht(n.pendingProps.value, i.value) || (l !== null ? l.push(c) : l = [c]);
        }
      } else if (n === al.current) {
        if (i = n.alternate, i === null) throw Error(o(387));
        i.memoizedState.memoizedState !== n.memoizedState.memoizedState && (l !== null ? l.push(Hn) : l = [Hn]);
      }
      n = n.return;
    }
    l !== null && $i(
      t,
      l,
      a,
      e
    ), t.flags |= 262144;
  }
  function du(l) {
    for (l = l.firstContext; l !== null; ) {
      if (!ht(
        l.context._currentValue,
        l.memoizedValue
      ))
        return !0;
      l = l.next;
    }
    return !1;
  }
  function Ga(l) {
    qa = l, Kt = null, l = l.dependencies, l !== null && (l.firstContext = null);
  }
  function wl(l) {
    return qs(qa, l);
  }
  function hu(l, t) {
    return qa === null && Ga(l), qs(l, t);
  }
  function qs(l, t) {
    var a = t._currentValue;
    if (t = { context: t, memoizedValue: a, next: null }, Kt === null) {
      if (l === null) throw Error(o(308));
      Kt = t, l.dependencies = { lanes: 0, firstContext: t }, l.flags |= 524288;
    } else Kt = Kt.next = t;
    return a;
  }
  var fh = typeof AbortController < "u" ? AbortController : function() {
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
  }, sh = f.unstable_scheduleCallback, oh = f.unstable_NormalPriority, Ul = {
    $$typeof: Ol,
    Consumer: null,
    Provider: null,
    _currentValue: null,
    _currentValue2: null,
    _threadCount: 0
  };
  function Fi() {
    return {
      controller: new fh(),
      data: /* @__PURE__ */ new Map(),
      refCount: 0
    };
  }
  function sn(l) {
    l.refCount--, l.refCount === 0 && sh(oh, function() {
      l.controller.abort();
    });
  }
  var on = null, Ii = 0, ge = 0, be = null;
  function rh(l, t) {
    if (on === null) {
      var a = on = [];
      Ii = 0, ge = tf(), be = {
        status: "pending",
        value: void 0,
        then: function(e) {
          a.push(e);
        }
      };
    }
    return Ii++, t.then(Gs, Gs), t;
  }
  function Gs() {
    if (--Ii === 0 && on !== null) {
      be !== null && (be.status = "fulfilled");
      var l = on;
      on = null, ge = 0, be = null;
      for (var t = 0; t < l.length; t++) (0, l[t])();
    }
  }
  function dh(l, t) {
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
  var Xs = E.S;
  E.S = function(l, t) {
    zr = H(), typeof t == "object" && t !== null && typeof t.then == "function" && rh(l, t), Xs !== null && Xs(l, t);
  };
  var Xa = d(null);
  function Pi() {
    var l = Xa.current;
    return l !== null ? l : pl.pooledCache;
  }
  function mu(l, t) {
    t === null ? O(Xa, Xa.current) : O(Xa, t.pool);
  }
  function Qs() {
    var l = Pi();
    return l === null ? null : { parent: Ul._currentValue, pool: l };
  }
  var Se = Error(o(460)), lc = Error(o(474)), vu = Error(o(542)), yu = { then: function() {
  } };
  function Zs(l) {
    return l = l.status, l === "fulfilled" || l === "rejected";
  }
  function Vs(l, t, a) {
    switch (a = l[a], a === void 0 ? l.push(t) : a !== t && (t.then(Xt, Xt), t = a), t.status) {
      case "fulfilled":
        return t.value;
      case "rejected":
        throw l = t.reason, ws(l), l;
      default:
        if (typeof t.status == "string") t.then(Xt, Xt);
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
            throw l = t.reason, ws(l), l;
        }
        throw Za = t, Se;
    }
  }
  function Qa(l) {
    try {
      var t = l._init;
      return t(l._payload);
    } catch (a) {
      throw a !== null && typeof a == "object" && typeof a.then == "function" ? (Za = a, Se) : a;
    }
  }
  var Za = null;
  function Ks() {
    if (Za === null) throw Error(o(459));
    var l = Za;
    return Za = null, l;
  }
  function ws(l) {
    if (l === Se || l === vu)
      throw Error(o(483));
  }
  var Ee = null, rn = 0;
  function pu(l) {
    var t = rn;
    return rn += 1, Ee === null && (Ee = []), Vs(Ee, l, t);
  }
  function dn(l, t) {
    t = t.props.ref, l.ref = t !== void 0 ? t : null;
  }
  function gu(l, t) {
    throw t.$$typeof === rl ? Error(o(525)) : (l = Object.prototype.toString.call(t), Error(
      o(
        31,
        l === "[object Object]" ? "object with keys {" + Object.keys(t).join(", ") + "}" : l
      )
    ));
  }
  function Js(l) {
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
      return r === null || r.tag !== 6 ? (r = Qi(v, m.mode, A), r.return = m, r) : (r = n(r, v), r.return = m, r);
    }
    function s(m, r, v, A) {
      var B = v.type;
      return B === Al ? x(
        m,
        r,
        v.props.children,
        A,
        v.key
      ) : r !== null && (r.elementType === B || typeof B == "object" && B !== null && B.$$typeof === jl && Qa(B) === r.type) ? (r = n(r, v.props), dn(r, v), r.return = m, r) : (r = ou(
        v.type,
        v.key,
        v.props,
        null,
        m.mode,
        A
      ), dn(r, v), r.return = m, r);
    }
    function y(m, r, v, A) {
      return r === null || r.tag !== 4 || r.stateNode.containerInfo !== v.containerInfo || r.stateNode.implementation !== v.implementation ? (r = Zi(v, m.mode, A), r.return = m, r) : (r = n(r, v.children || []), r.return = m, r);
    }
    function x(m, r, v, A, B) {
      return r === null || r.tag !== 7 ? (r = Ba(
        v,
        m.mode,
        A,
        B
      ), r.return = m, r) : (r = n(r, v), r.return = m, r);
    }
    function z(m, r, v) {
      if (typeof r == "string" && r !== "" || typeof r == "number" || typeof r == "bigint")
        return r = Qi(
          "" + r,
          m.mode,
          v
        ), r.return = m, r;
      if (typeof r == "object" && r !== null) {
        switch (r.$$typeof) {
          case Bl:
            return v = ou(
              r.type,
              r.key,
              r.props,
              null,
              m.mode,
              v
            ), dn(v, r), v.return = m, v;
          case Cl:
            return r = Zi(
              r,
              m.mode,
              v
            ), r.return = m, r;
          case jl:
            return r = Qa(r), z(m, r, v);
        }
        if (Fl(r) || gl(r))
          return r = Ba(
            r,
            m.mode,
            v,
            null
          ), r.return = m, r;
        if (typeof r.then == "function")
          return z(m, pu(r), v);
        if (r.$$typeof === Ol)
          return z(
            m,
            hu(m, r),
            v
          );
        gu(m, r);
      }
      return null;
    }
    function g(m, r, v, A) {
      var B = r !== null ? r.key : null;
      if (typeof v == "string" && v !== "" || typeof v == "number" || typeof v == "bigint")
        return B !== null ? null : c(m, r, "" + v, A);
      if (typeof v == "object" && v !== null) {
        switch (v.$$typeof) {
          case Bl:
            return v.key === B ? s(m, r, v, A) : null;
          case Cl:
            return v.key === B ? y(m, r, v, A) : null;
          case jl:
            return v = Qa(v), g(m, r, v, A);
        }
        if (Fl(v) || gl(v))
          return B !== null ? null : x(m, r, v, A, null);
        if (typeof v.then == "function")
          return g(
            m,
            r,
            pu(v),
            A
          );
        if (v.$$typeof === Ol)
          return g(
            m,
            r,
            hu(m, v),
            A
          );
        gu(m, v);
      }
      return null;
    }
    function b(m, r, v, A, B) {
      if (typeof A == "string" && A !== "" || typeof A == "number" || typeof A == "bigint")
        return m = m.get(v) || null, c(r, m, "" + A, B);
      if (typeof A == "object" && A !== null) {
        switch (A.$$typeof) {
          case Bl:
            return m = m.get(
              A.key === null ? v : A.key
            ) || null, s(r, m, A, B);
          case Cl:
            return m = m.get(
              A.key === null ? v : A.key
            ) || null, y(r, m, A, B);
          case jl:
            return A = Qa(A), b(
              m,
              r,
              v,
              A,
              B
            );
        }
        if (Fl(A) || gl(A))
          return m = m.get(v) || null, x(r, m, A, B, null);
        if (typeof A.then == "function")
          return b(
            m,
            r,
            v,
            pu(A),
            B
          );
        if (A.$$typeof === Ol)
          return b(
            m,
            r,
            v,
            hu(r, A),
            B
          );
        gu(r, A);
      }
      return null;
    }
    function D(m, r, v, A) {
      for (var B = null, nl = null, j = r, J = r = 0, P = null; j !== null && J < v.length; J++) {
        j.index > J ? (P = j, j = null) : P = j.sibling;
        var ul = g(
          m,
          j,
          v[J],
          A
        );
        if (ul === null) {
          j === null && (j = P);
          break;
        }
        l && j && ul.alternate === null && t(m, j), r = u(ul, r, J), nl === null ? B = ul : nl.sibling = ul, nl = ul, j = P;
      }
      if (J === v.length)
        return a(m, j), ll && Vt(m, J), B;
      if (j === null) {
        for (; J < v.length; J++)
          j = z(m, v[J], A), j !== null && (r = u(
            j,
            r,
            J
          ), nl === null ? B = j : nl.sibling = j, nl = j);
        return ll && Vt(m, J), B;
      }
      for (j = e(j); J < v.length; J++)
        P = b(
          j,
          m,
          J,
          v[J],
          A
        ), P !== null && (l && P.alternate !== null && j.delete(
          P.key === null ? J : P.key
        ), r = u(
          P,
          r,
          J
        ), nl === null ? B = P : nl.sibling = P, nl = P);
      return l && j.forEach(function(Oa) {
        return t(m, Oa);
      }), ll && Vt(m, J), B;
    }
    function G(m, r, v, A) {
      if (v == null) throw Error(o(151));
      for (var B = null, nl = null, j = r, J = r = 0, P = null, ul = v.next(); j !== null && !ul.done; J++, ul = v.next()) {
        j.index > J ? (P = j, j = null) : P = j.sibling;
        var Oa = g(m, j, ul.value, A);
        if (Oa === null) {
          j === null && (j = P);
          break;
        }
        l && j && Oa.alternate === null && t(m, j), r = u(Oa, r, J), nl === null ? B = Oa : nl.sibling = Oa, nl = Oa, j = P;
      }
      if (ul.done)
        return a(m, j), ll && Vt(m, J), B;
      if (j === null) {
        for (; !ul.done; J++, ul = v.next())
          ul = z(m, ul.value, A), ul !== null && (r = u(ul, r, J), nl === null ? B = ul : nl.sibling = ul, nl = ul);
        return ll && Vt(m, J), B;
      }
      for (j = e(j); !ul.done; J++, ul = v.next())
        ul = b(j, m, J, ul.value, A), ul !== null && (l && ul.alternate !== null && j.delete(ul.key === null ? J : ul.key), r = u(ul, r, J), nl === null ? B = ul : nl.sibling = ul, nl = ul);
      return l && j.forEach(function(Am) {
        return t(m, Am);
      }), ll && Vt(m, J), B;
    }
    function yl(m, r, v, A) {
      if (typeof v == "object" && v !== null && v.type === Al && v.key === null && (v = v.props.children), typeof v == "object" && v !== null) {
        switch (v.$$typeof) {
          case Bl:
            l: {
              for (var B = v.key; r !== null; ) {
                if (r.key === B) {
                  if (B = v.type, B === Al) {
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
                  } else if (r.elementType === B || typeof B == "object" && B !== null && B.$$typeof === jl && Qa(B) === r.type) {
                    a(
                      m,
                      r.sibling
                    ), A = n(r, v.props), dn(A, v), A.return = m, m = A;
                    break l;
                  }
                  a(m, r);
                  break;
                } else t(m, r);
                r = r.sibling;
              }
              v.type === Al ? (A = Ba(
                v.props.children,
                m.mode,
                A,
                v.key
              ), A.return = m, m = A) : (A = ou(
                v.type,
                v.key,
                v.props,
                null,
                m.mode,
                A
              ), dn(A, v), A.return = m, m = A);
            }
            return i(m);
          case Cl:
            l: {
              for (B = v.key; r !== null; ) {
                if (r.key === B)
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
              A = Zi(v, m.mode, A), A.return = m, m = A;
            }
            return i(m);
          case jl:
            return v = Qa(v), yl(
              m,
              r,
              v,
              A
            );
        }
        if (Fl(v))
          return D(
            m,
            r,
            v,
            A
          );
        if (gl(v)) {
          if (B = gl(v), typeof B != "function") throw Error(o(150));
          return v = B.call(v), G(
            m,
            r,
            v,
            A
          );
        }
        if (typeof v.then == "function")
          return yl(
            m,
            r,
            pu(v),
            A
          );
        if (v.$$typeof === Ol)
          return yl(
            m,
            r,
            hu(m, v),
            A
          );
        gu(m, v);
      }
      return typeof v == "string" && v !== "" || typeof v == "number" || typeof v == "bigint" ? (v = "" + v, r !== null && r.tag === 6 ? (a(m, r.sibling), A = n(r, v), A.return = m, m = A) : (a(m, r), A = Qi(v, m.mode, A), A.return = m, m = A), i(m)) : a(m, r);
    }
    return function(m, r, v, A) {
      try {
        rn = 0;
        var B = yl(
          m,
          r,
          v,
          A
        );
        return Ee = null, B;
      } catch (j) {
        if (j === Se || j === vu) throw j;
        var nl = mt(29, j, null, m.mode);
        return nl.lanes = A, nl.return = m, nl;
      }
    };
  }
  var Va = Js(!0), ks = Js(!1), ra = !1;
  function tc(l) {
    l.updateQueue = {
      baseState: l.memoizedState,
      firstBaseUpdate: null,
      lastBaseUpdate: null,
      shared: { pending: null, lanes: 0, hiddenCallbacks: null },
      callbacks: null
    };
  }
  function ac(l, t) {
    l = l.updateQueue, t.updateQueue === l && (t.updateQueue = {
      baseState: l.baseState,
      firstBaseUpdate: l.firstBaseUpdate,
      lastBaseUpdate: l.lastBaseUpdate,
      shared: l.shared,
      callbacks: null
    });
  }
  function da(l) {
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
  function hn(l, t, a) {
    if (t = t.updateQueue, t !== null && (t = t.shared, (a & 4194048) !== 0)) {
      var e = t.lanes;
      e &= l.pendingLanes, a |= e, t.lanes = a, qf(l, a);
    }
  }
  function ec(l, t) {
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
  var nc = !1;
  function mn() {
    if (nc) {
      var l = be;
      if (l !== null) throw l;
    }
  }
  function vn(l, t, a, e) {
    nc = !1;
    var n = l.updateQueue;
    ra = !1;
    var u = n.firstBaseUpdate, i = n.lastBaseUpdate, c = n.shared.pending;
    if (c !== null) {
      n.shared.pending = null;
      var s = c, y = s.next;
      s.next = null, i === null ? u = y : i.next = y, i = s;
      var x = l.alternate;
      x !== null && (x = x.updateQueue, c = x.lastBaseUpdate, c !== i && (c === null ? x.firstBaseUpdate = y : c.next = y, x.lastBaseUpdate = s));
    }
    if (u !== null) {
      var z = n.baseState;
      i = 0, x = y = s = null, c = u;
      do {
        var g = c.lane & -536870913, b = g !== c.lane;
        if (b ? (I & g) === g : (e & g) === g) {
          g !== 0 && g === ge && (nc = !0), x !== null && (x = x.next = {
            lane: 0,
            tag: c.tag,
            payload: c.payload,
            callback: null,
            next: null
          });
          l: {
            var D = l, G = c;
            g = t;
            var yl = a;
            switch (G.tag) {
              case 1:
                if (D = G.payload, typeof D == "function") {
                  z = D.call(yl, z, g);
                  break l;
                }
                z = D;
                break l;
              case 3:
                D.flags = D.flags & -65537 | 128;
              case 0:
                if (D = G.payload, g = typeof D == "function" ? D.call(yl, z, g) : D, g == null) break l;
                z = L({}, z, g);
                break l;
              case 2:
                ra = !0;
            }
          }
          g = c.callback, g !== null && (l.flags |= 64, b && (l.flags |= 8192), b = n.callbacks, b === null ? n.callbacks = [g] : b.push(g));
        } else
          b = {
            lane: g,
            tag: c.tag,
            payload: c.payload,
            callback: c.callback,
            next: null
          }, x === null ? (y = x = b, s = z) : x = x.next = b, i |= g;
        if (c = c.next, c === null) {
          if (c = n.shared.pending, c === null)
            break;
          b = c, c = b.next, b.next = null, n.lastBaseUpdate = b, n.shared.pending = null;
        }
      } while (!0);
      x === null && (s = z), n.baseState = s, n.firstBaseUpdate = y, n.lastBaseUpdate = x, u === null && (n.shared.lanes = 0), ga |= i, l.lanes = i, l.memoizedState = z;
    }
  }
  function Ws(l, t) {
    if (typeof l != "function")
      throw Error(o(191, l));
    l.call(t);
  }
  function $s(l, t) {
    var a = l.callbacks;
    if (a !== null)
      for (l.callbacks = null, l = 0; l < a.length; l++)
        Ws(a[l], t);
  }
  var xe = d(null), bu = d(0);
  function Fs(l, t) {
    l = ta, O(bu, l), O(xe, t), ta = l | t.baseLanes;
  }
  function uc() {
    O(bu, ta), O(xe, xe.current);
  }
  function ic() {
    ta = bu.current, N(xe), N(bu);
  }
  var vt = d(null), Ot = null;
  function ma(l) {
    var t = l.alternate;
    O(Nl, Nl.current & 1), O(vt, l), Ot === null && (t === null || xe.current !== null || t.memoizedState !== null) && (Ot = l);
  }
  function cc(l) {
    O(Nl, Nl.current), O(vt, l), Ot === null && (Ot = l);
  }
  function Is(l) {
    l.tag === 22 ? (O(Nl, Nl.current), O(vt, l), Ot === null && (Ot = l)) : va();
  }
  function va() {
    O(Nl, Nl.current), O(vt, vt.current);
  }
  function yt(l) {
    N(vt), Ot === l && (Ot = null), N(Nl);
  }
  var Nl = d(0);
  function Su(l) {
    for (var t = l; t !== null; ) {
      if (t.tag === 13) {
        var a = t.memoizedState;
        if (a !== null && (a = a.dehydrated, a === null || mf(a) || vf(a)))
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
  var Jt = 0, w = null, ml = null, Dl = null, Eu = !1, Ae = !1, Ka = !1, xu = 0, yn = 0, Te = null, hh = 0;
  function Tl() {
    throw Error(o(321));
  }
  function fc(l, t) {
    if (t === null) return !1;
    for (var a = 0; a < t.length && a < l.length; a++)
      if (!ht(l[a], t[a])) return !1;
    return !0;
  }
  function sc(l, t, a, e, n, u) {
    return Jt = u, w = t, t.memoizedState = null, t.updateQueue = null, t.lanes = 0, E.H = l === null || l.memoizedState === null ? Lo : Tc, Ka = !1, u = a(e, n), Ka = !1, Ae && (u = lo(
      t,
      a,
      e,
      n
    )), Ps(l), u;
  }
  function Ps(l) {
    E.H = bn;
    var t = ml !== null && ml.next !== null;
    if (Jt = 0, Dl = ml = w = null, Eu = !1, yn = 0, Te = null, t) throw Error(o(300));
    l === null || Ml || (l = l.dependencies, l !== null && du(l) && (Ml = !0));
  }
  function lo(l, t, a, e) {
    w = l;
    var n = 0;
    do {
      if (Ae && (Te = null), yn = 0, Ae = !1, 25 <= n) throw Error(o(301));
      if (n += 1, Dl = ml = null, l.updateQueue != null) {
        var u = l.updateQueue;
        u.lastEffect = null, u.events = null, u.stores = null, u.memoCache != null && (u.memoCache.index = 0);
      }
      E.H = Bo, u = t(a, e);
    } while (Ae);
    return u;
  }
  function mh() {
    var l = E.H, t = l.useState()[0];
    return t = typeof t.then == "function" ? pn(t) : t, l = l.useState()[0], (ml !== null ? ml.memoizedState : null) !== l && (w.flags |= 1024), t;
  }
  function oc() {
    var l = xu !== 0;
    return xu = 0, l;
  }
  function rc(l, t, a) {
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
    Jt = 0, Dl = ml = w = null, Ae = !1, yn = xu = 0, Te = null;
  }
  function lt() {
    var l = {
      memoizedState: null,
      baseState: null,
      baseQueue: null,
      queue: null,
      next: null
    };
    return Dl === null ? w.memoizedState = Dl = l : Dl = Dl.next = l, Dl;
  }
  function _l() {
    if (ml === null) {
      var l = w.alternate;
      l = l !== null ? l.memoizedState : null;
    } else l = ml.next;
    var t = Dl === null ? w.memoizedState : Dl.next;
    if (t !== null)
      Dl = t, ml = l;
    else {
      if (l === null)
        throw w.alternate === null ? Error(o(467)) : Error(o(310));
      ml = l, l = {
        memoizedState: ml.memoizedState,
        baseState: ml.baseState,
        baseQueue: ml.baseQueue,
        queue: ml.queue,
        next: null
      }, Dl === null ? w.memoizedState = Dl = l : Dl = Dl.next = l;
    }
    return Dl;
  }
  function Au() {
    return { lastEffect: null, events: null, stores: null, memoCache: null };
  }
  function pn(l) {
    var t = yn;
    return yn += 1, Te === null && (Te = []), l = Vs(Te, l, t), t = w, (Dl === null ? t.memoizedState : Dl.next) === null && (t = t.alternate, E.H = t === null || t.memoizedState === null ? Lo : Tc), l;
  }
  function Tu(l) {
    if (l !== null && typeof l == "object") {
      if (typeof l.then == "function") return pn(l);
      if (l.$$typeof === Ol) return wl(l);
    }
    throw Error(o(438, String(l)));
  }
  function hc(l) {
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
    if (t == null && (t = { data: [], index: 0 }), a === null && (a = Au(), w.updateQueue = a), a.memoCache = t, a = t.data[t.index], a === void 0)
      for (a = t.data[t.index] = Array(l), e = 0; e < l; e++)
        a[e] = Ql;
    return t.index++, a;
  }
  function kt(l, t) {
    return typeof t == "function" ? t(l) : t;
  }
  function zu(l) {
    var t = _l();
    return mc(t, ml, l);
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
      var c = i = null, s = null, y = t, x = !1;
      do {
        var z = y.lane & -536870913;
        if (z !== y.lane ? (I & z) === z : (Jt & z) === z) {
          var g = y.revertLane;
          if (g === 0)
            s !== null && (s = s.next = {
              lane: 0,
              revertLane: 0,
              gesture: null,
              action: y.action,
              hasEagerState: y.hasEagerState,
              eagerState: y.eagerState,
              next: null
            }), z === ge && (x = !0);
          else if ((Jt & g) === g) {
            y = y.next, g === ge && (x = !0);
            continue;
          } else
            z = {
              lane: 0,
              revertLane: y.revertLane,
              gesture: null,
              action: y.action,
              hasEagerState: y.hasEagerState,
              eagerState: y.eagerState,
              next: null
            }, s === null ? (c = s = z, i = u) : s = s.next = z, w.lanes |= g, ga |= g;
          z = y.action, Ka && a(u, z), u = y.hasEagerState ? y.eagerState : a(u, z);
        } else
          g = {
            lane: z,
            revertLane: y.revertLane,
            gesture: y.gesture,
            action: y.action,
            hasEagerState: y.hasEagerState,
            eagerState: y.eagerState,
            next: null
          }, s === null ? (c = s = g, i = u) : s = s.next = g, w.lanes |= z, ga |= z;
        y = y.next;
      } while (y !== null && y !== t);
      if (s === null ? i = u : s.next = c, !ht(u, l.memoizedState) && (Ml = !0, x && (a = be, a !== null)))
        throw a;
      l.memoizedState = u, l.baseState = i, l.baseQueue = s, e.lastRenderedState = u;
    }
    return n === null && (e.lanes = 0), [l.memoizedState, e.dispatch];
  }
  function vc(l) {
    var t = _l(), a = t.queue;
    if (a === null) throw Error(o(311));
    a.lastRenderedReducer = l;
    var e = a.dispatch, n = a.pending, u = t.memoizedState;
    if (n !== null) {
      a.pending = null;
      var i = n = n.next;
      do
        u = l(u, i.action), i = i.next;
      while (i !== n);
      ht(u, t.memoizedState) || (Ml = !0), t.memoizedState = u, t.baseQueue === null && (t.baseState = u), a.lastRenderedState = u;
    }
    return [u, e];
  }
  function to(l, t, a) {
    var e = w, n = _l(), u = ll;
    if (u) {
      if (a === void 0) throw Error(o(407));
      a = a();
    } else a = t();
    var i = !ht(
      (ml || n).memoizedState,
      a
    );
    if (i && (n.memoizedState = a, Ml = !0), n = n.queue, gc(no.bind(null, e, n, l), [
      l
    ]), n.getSnapshot !== t || i || Dl !== null && Dl.memoizedState.tag & 1) {
      if (e.flags |= 2048, ze(
        9,
        { destroy: void 0 },
        eo.bind(
          null,
          e,
          n,
          a,
          t
        ),
        null
      ), pl === null) throw Error(o(349));
      u || (Jt & 127) !== 0 || ao(e, t, a);
    }
    return a;
  }
  function ao(l, t, a) {
    l.flags |= 16384, l = { getSnapshot: t, value: a }, t = w.updateQueue, t === null ? (t = Au(), w.updateQueue = t, t.stores = [l]) : (a = t.stores, a === null ? t.stores = [l] : a.push(l));
  }
  function eo(l, t, a, e) {
    t.value = a, t.getSnapshot = e, uo(t) && io(l);
  }
  function no(l, t, a) {
    return a(function() {
      uo(t) && io(l);
    });
  }
  function uo(l) {
    var t = l.getSnapshot;
    l = l.value;
    try {
      var a = t();
      return !ht(l, a);
    } catch {
      return !0;
    }
  }
  function io(l) {
    var t = La(l, 2);
    t !== null && st(t, l, 2);
  }
  function yc(l) {
    var t = lt();
    if (typeof l == "function") {
      var a = l;
      if (l = a(), Ka) {
        na(!0);
        try {
          a();
        } finally {
          na(!1);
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
  function co(l, t, a, e) {
    return l.baseState = a, mc(
      l,
      ml,
      typeof e == "function" ? e : kt
    );
  }
  function vh(l, t, a, e, n) {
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
      E.T !== null ? a(!0) : u.isTransition = !1, e(u), a = t.pending, a === null ? (u.next = t.pending = u, fo(t, u)) : (u.next = a.next, t.pending = a.next = u);
    }
  }
  function fo(l, t) {
    var a = t.action, e = t.payload, n = l.state;
    if (t.isTransition) {
      var u = E.T, i = {};
      E.T = i;
      try {
        var c = a(n, e), s = E.S;
        s !== null && s(i, c), so(l, t, c);
      } catch (y) {
        pc(l, t, y);
      } finally {
        u !== null && i.types !== null && (u.types = i.types), E.T = u;
      }
    } else
      try {
        u = a(n, e), so(l, t, u);
      } catch (y) {
        pc(l, t, y);
      }
  }
  function so(l, t, a) {
    a !== null && typeof a == "object" && typeof a.then == "function" ? a.then(
      function(e) {
        oo(l, t, e);
      },
      function(e) {
        return pc(l, t, e);
      }
    ) : oo(l, t, a);
  }
  function oo(l, t, a) {
    t.status = "fulfilled", t.value = a, ro(t), l.state = a, t = l.pending, t !== null && (a = t.next, a === t ? l.pending = null : (a = a.next, t.next = a, fo(l, a)));
  }
  function pc(l, t, a) {
    var e = l.pending;
    if (l.pending = null, e !== null) {
      e = e.next;
      do
        t.status = "rejected", t.reason = a, ro(t), t = t.next;
      while (t !== e);
    }
    l.action = null;
  }
  function ro(l) {
    l = l.listeners;
    for (var t = 0; t < l.length; t++) (0, l[t])();
  }
  function ho(l, t) {
    return t;
  }
  function mo(l, t) {
    if (ll) {
      var a = pl.formState;
      if (a !== null) {
        l: {
          var e = w;
          if (ll) {
            if (Sl) {
              t: {
                for (var n = Sl, u = _t; n.nodeType !== 8; ) {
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
                Sl = Ut(
                  n.nextSibling
                ), e = n.data === "F!";
                break l;
              }
            }
            sa(e);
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
      lastRenderedReducer: ho,
      lastRenderedState: t
    }, a.queue = e, a = Co.bind(
      null,
      w,
      e
    ), e.dispatch = a, e = yc(!1), u = Ac.bind(
      null,
      w,
      !1,
      e.queue
    ), e = lt(), n = {
      state: t,
      dispatch: null,
      action: l,
      pending: null
    }, e.queue = n, a = vh.bind(
      null,
      w,
      n,
      u,
      a
    ), n.dispatch = a, e.memoizedState = l, [t, a, !1];
  }
  function vo(l) {
    var t = _l();
    return yo(t, ml, l);
  }
  function yo(l, t, a) {
    if (t = mc(
      l,
      t,
      ho
    )[0], l = zu(kt)[0], typeof t == "object" && t !== null && typeof t.then == "function")
      try {
        var e = pn(t);
      } catch (i) {
        throw i === Se ? vu : i;
      }
    else e = t;
    t = _l();
    var n = t.queue, u = n.dispatch;
    return a !== t.memoizedState && (w.flags |= 2048, ze(
      9,
      { destroy: void 0 },
      yh.bind(null, n, a),
      null
    )), [e, u, l];
  }
  function yh(l, t) {
    l.action = t;
  }
  function po(l) {
    var t = _l(), a = ml;
    if (a !== null)
      return yo(t, a, l);
    _l(), t = t.memoizedState, a = _l();
    var e = a.queue.dispatch;
    return a.memoizedState = l, [t, e, !1];
  }
  function ze(l, t, a, e) {
    return l = { tag: l, create: a, deps: e, inst: t, next: null }, t = w.updateQueue, t === null && (t = Au(), w.updateQueue = t), a = t.lastEffect, a === null ? t.lastEffect = l.next = l : (e = a.next, a.next = l, l.next = e, t.lastEffect = l), l;
  }
  function go() {
    return _l().memoizedState;
  }
  function Nu(l, t, a, e) {
    var n = lt();
    w.flags |= l, n.memoizedState = ze(
      1 | t,
      { destroy: void 0 },
      a,
      e === void 0 ? null : e
    );
  }
  function _u(l, t, a, e) {
    var n = _l();
    e = e === void 0 ? null : e;
    var u = n.memoizedState.inst;
    ml !== null && e !== null && fc(e, ml.memoizedState.deps) ? n.memoizedState = ze(t, u, a, e) : (w.flags |= l, n.memoizedState = ze(
      1 | t,
      u,
      a,
      e
    ));
  }
  function bo(l, t) {
    Nu(8390656, 8, l, t);
  }
  function gc(l, t) {
    _u(2048, 8, l, t);
  }
  function ph(l) {
    w.flags |= 4;
    var t = w.updateQueue;
    if (t === null)
      t = Au(), w.updateQueue = t, t.events = [l];
    else {
      var a = t.events;
      a === null ? t.events = [l] : a.push(l);
    }
  }
  function So(l) {
    var t = _l().memoizedState;
    return ph({ ref: t, nextImpl: l }), function() {
      if ((il & 2) !== 0) throw Error(o(440));
      return t.impl.apply(void 0, arguments);
    };
  }
  function Eo(l, t) {
    return _u(4, 2, l, t);
  }
  function xo(l, t) {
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
  function To(l, t, a) {
    a = a != null ? a.concat([l]) : null, _u(4, 4, Ao.bind(null, t, l), a);
  }
  function bc() {
  }
  function zo(l, t) {
    var a = _l();
    t = t === void 0 ? null : t;
    var e = a.memoizedState;
    return t !== null && fc(t, e[1]) ? e[0] : (a.memoizedState = [l, t], l);
  }
  function No(l, t) {
    var a = _l();
    t = t === void 0 ? null : t;
    var e = a.memoizedState;
    if (t !== null && fc(t, e[1]))
      return e[0];
    if (e = l(), Ka) {
      na(!0);
      try {
        l();
      } finally {
        na(!1);
      }
    }
    return a.memoizedState = [e, t], e;
  }
  function Sc(l, t, a) {
    return a === void 0 || (Jt & 1073741824) !== 0 && (I & 261930) === 0 ? l.memoizedState = t : (l.memoizedState = a, l = _r(), w.lanes |= l, ga |= l, a);
  }
  function _o(l, t, a, e) {
    return ht(a, t) ? a : xe.current !== null ? (l = Sc(l, a, e), ht(l, t) || (Ml = !0), l) : (Jt & 42) === 0 || (Jt & 1073741824) !== 0 && (I & 261930) === 0 ? (Ml = !0, l.memoizedState = a) : (l = _r(), w.lanes |= l, ga |= l, t);
  }
  function Oo(l, t, a, e, n) {
    var u = _.p;
    _.p = u !== 0 && 8 > u ? u : 8;
    var i = E.T, c = {};
    E.T = c, Ac(l, !1, t, a);
    try {
      var s = n(), y = E.S;
      if (y !== null && y(c, s), s !== null && typeof s == "object" && typeof s.then == "function") {
        var x = dh(
          s,
          e
        );
        gn(
          l,
          t,
          x,
          bt(l)
        );
      } else
        gn(
          l,
          t,
          e,
          bt(l)
        );
    } catch (z) {
      gn(
        l,
        t,
        { then: function() {
        }, status: "rejected", reason: z },
        bt()
      );
    } finally {
      _.p = u, i !== null && c.types !== null && (i.types = c.types), E.T = i;
    }
  }
  function gh() {
  }
  function Ec(l, t, a, e) {
    if (l.tag !== 5) throw Error(o(476));
    var n = Uo(l).queue;
    Oo(
      l,
      n,
      t,
      q,
      a === null ? gh : function() {
        return Do(l), a(e);
      }
    );
  }
  function Uo(l) {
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
  function Do(l) {
    var t = Uo(l);
    t.next === null && (t = l.alternate.memoizedState), gn(
      l,
      t.next.queue,
      {},
      bt()
    );
  }
  function xc() {
    return wl(Hn);
  }
  function Mo() {
    return _l().memoizedState;
  }
  function Ro() {
    return _l().memoizedState;
  }
  function bh(l) {
    for (var t = l.return; t !== null; ) {
      switch (t.tag) {
        case 24:
        case 3:
          var a = bt();
          l = da(a);
          var e = ha(t, l, a);
          e !== null && (st(e, t, a), hn(e, t, a)), t = { cache: Fi() }, l.payload = t;
          return;
      }
      t = t.return;
    }
  }
  function Sh(l, t, a) {
    var e = bt();
    a = {
      lane: e,
      revertLane: 0,
      gesture: null,
      action: a,
      hasEagerState: !1,
      eagerState: null,
      next: null
    }, Ou(l) ? jo(t, a) : (a = Gi(l, t, a, e), a !== null && (st(a, l, e), Ho(a, t, e)));
  }
  function Co(l, t, a) {
    var e = bt();
    gn(l, t, a, e);
  }
  function gn(l, t, a, e) {
    var n = {
      lane: e,
      revertLane: 0,
      gesture: null,
      action: a,
      hasEagerState: !1,
      eagerState: null,
      next: null
    };
    if (Ou(l)) jo(t, n);
    else {
      var u = l.alternate;
      if (l.lanes === 0 && (u === null || u.lanes === 0) && (u = t.lastRenderedReducer, u !== null))
        try {
          var i = t.lastRenderedState, c = u(i, a);
          if (n.hasEagerState = !0, n.eagerState = c, ht(c, i))
            return fu(l, t, n, 0), pl === null && cu(), !1;
        } catch {
        }
      if (a = Gi(l, t, n, e), a !== null)
        return st(a, l, e), Ho(a, t, e), !0;
    }
    return !1;
  }
  function Ac(l, t, a, e) {
    if (e = {
      lane: 2,
      revertLane: tf(),
      gesture: null,
      action: e,
      hasEagerState: !1,
      eagerState: null,
      next: null
    }, Ou(l)) {
      if (t) throw Error(o(479));
    } else
      t = Gi(
        l,
        a,
        e,
        2
      ), t !== null && st(t, l, 2);
  }
  function Ou(l) {
    var t = l.alternate;
    return l === w || t !== null && t === w;
  }
  function jo(l, t) {
    Ae = Eu = !0;
    var a = l.pending;
    a === null ? t.next = t : (t.next = a.next, a.next = t), l.pending = t;
  }
  function Ho(l, t, a) {
    if ((a & 4194048) !== 0) {
      var e = t.lanes;
      e &= l.pendingLanes, a |= e, t.lanes = a, qf(l, a);
    }
  }
  var bn = {
    readContext: wl,
    use: Tu,
    useCallback: Tl,
    useContext: Tl,
    useEffect: Tl,
    useImperativeHandle: Tl,
    useLayoutEffect: Tl,
    useInsertionEffect: Tl,
    useMemo: Tl,
    useReducer: Tl,
    useRef: Tl,
    useState: Tl,
    useDebugValue: Tl,
    useDeferredValue: Tl,
    useTransition: Tl,
    useSyncExternalStore: Tl,
    useId: Tl,
    useHostTransitionStatus: Tl,
    useFormState: Tl,
    useActionState: Tl,
    useOptimistic: Tl,
    useMemoCache: Tl,
    useCacheRefresh: Tl
  };
  bn.useEffectEvent = Tl;
  var Lo = {
    readContext: wl,
    use: Tu,
    useCallback: function(l, t) {
      return lt().memoizedState = [
        l,
        t === void 0 ? null : t
      ], l;
    },
    useContext: wl,
    useEffect: bo,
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
      if (Ka) {
        na(!0);
        try {
          l();
        } finally {
          na(!1);
        }
      }
      return a.memoizedState = [e, t], e;
    },
    useReducer: function(l, t, a) {
      var e = lt();
      if (a !== void 0) {
        var n = a(t);
        if (Ka) {
          na(!0);
          try {
            a(t);
          } finally {
            na(!1);
          }
        }
      } else n = t;
      return e.memoizedState = e.baseState = n, l = {
        pending: null,
        lanes: 0,
        dispatch: null,
        lastRenderedReducer: l,
        lastRenderedState: n
      }, e.queue = l, l = l.dispatch = Sh.bind(
        null,
        w,
        l
      ), [e.memoizedState, l];
    },
    useRef: function(l) {
      var t = lt();
      return l = { current: l }, t.memoizedState = l;
    },
    useState: function(l) {
      l = yc(l);
      var t = l.queue, a = Co.bind(null, w, t);
      return t.dispatch = a, [l.memoizedState, a];
    },
    useDebugValue: bc,
    useDeferredValue: function(l, t) {
      var a = lt();
      return Sc(a, l, t);
    },
    useTransition: function() {
      var l = yc(!1);
      return l = Oo.bind(
        null,
        w,
        l.queue,
        !0,
        !1
      ), lt().memoizedState = l, [!1, l];
    },
    useSyncExternalStore: function(l, t, a) {
      var e = w, n = lt();
      if (ll) {
        if (a === void 0)
          throw Error(o(407));
        a = a();
      } else {
        if (a = t(), pl === null)
          throw Error(o(349));
        (I & 127) !== 0 || ao(e, t, a);
      }
      n.memoizedState = a;
      var u = { value: a, getSnapshot: t };
      return n.queue = u, bo(no.bind(null, e, u, l), [
        l
      ]), e.flags |= 2048, ze(
        9,
        { destroy: void 0 },
        eo.bind(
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
      if (ll) {
        var a = Lt, e = Ht;
        a = (e & ~(1 << 32 - dt(e) - 1)).toString(32) + a, t = "_" + t + "R_" + a, a = xu++, 0 < a && (t += "H" + a.toString(32)), t += "_";
      } else
        a = hh++, t = "_" + t + "r_" + a.toString(32) + "_";
      return l.memoizedState = t;
    },
    useHostTransitionStatus: xc,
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
        w,
        !0,
        a
      ), a.dispatch = t, [l, t];
    },
    useMemoCache: hc,
    useCacheRefresh: function() {
      return lt().memoizedState = bh.bind(
        null,
        w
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
  }, Tc = {
    readContext: wl,
    use: Tu,
    useCallback: zo,
    useContext: wl,
    useEffect: gc,
    useImperativeHandle: To,
    useInsertionEffect: Eo,
    useLayoutEffect: xo,
    useMemo: No,
    useReducer: zu,
    useRef: go,
    useState: function() {
      return zu(kt);
    },
    useDebugValue: bc,
    useDeferredValue: function(l, t) {
      var a = _l();
      return _o(
        a,
        ml.memoizedState,
        l,
        t
      );
    },
    useTransition: function() {
      var l = zu(kt)[0], t = _l().memoizedState;
      return [
        typeof l == "boolean" ? l : pn(l),
        t
      ];
    },
    useSyncExternalStore: to,
    useId: Mo,
    useHostTransitionStatus: xc,
    useFormState: vo,
    useActionState: vo,
    useOptimistic: function(l, t) {
      var a = _l();
      return co(a, ml, l, t);
    },
    useMemoCache: hc,
    useCacheRefresh: Ro
  };
  Tc.useEffectEvent = So;
  var Bo = {
    readContext: wl,
    use: Tu,
    useCallback: zo,
    useContext: wl,
    useEffect: gc,
    useImperativeHandle: To,
    useInsertionEffect: Eo,
    useLayoutEffect: xo,
    useMemo: No,
    useReducer: vc,
    useRef: go,
    useState: function() {
      return vc(kt);
    },
    useDebugValue: bc,
    useDeferredValue: function(l, t) {
      var a = _l();
      return ml === null ? Sc(a, l, t) : _o(
        a,
        ml.memoizedState,
        l,
        t
      );
    },
    useTransition: function() {
      var l = vc(kt)[0], t = _l().memoizedState;
      return [
        typeof l == "boolean" ? l : pn(l),
        t
      ];
    },
    useSyncExternalStore: to,
    useId: Mo,
    useHostTransitionStatus: xc,
    useFormState: po,
    useActionState: po,
    useOptimistic: function(l, t) {
      var a = _l();
      return ml !== null ? co(a, ml, l, t) : (a.baseState = l, [l, a.queue.dispatch]);
    },
    useMemoCache: hc,
    useCacheRefresh: Ro
  };
  Bo.useEffectEvent = So;
  function zc(l, t, a, e) {
    t = l.memoizedState, a = a(e, t), a = a == null ? t : L({}, t, a), l.memoizedState = a, l.lanes === 0 && (l.updateQueue.baseState = a);
  }
  var Nc = {
    enqueueSetState: function(l, t, a) {
      l = l._reactInternals;
      var e = bt(), n = da(e);
      n.payload = t, a != null && (n.callback = a), t = ha(l, n, e), t !== null && (st(t, l, e), hn(t, l, e));
    },
    enqueueReplaceState: function(l, t, a) {
      l = l._reactInternals;
      var e = bt(), n = da(e);
      n.tag = 1, n.payload = t, a != null && (n.callback = a), t = ha(l, n, e), t !== null && (st(t, l, e), hn(t, l, e));
    },
    enqueueForceUpdate: function(l, t) {
      l = l._reactInternals;
      var a = bt(), e = da(a);
      e.tag = 2, t != null && (e.callback = t), t = ha(l, e, a), t !== null && (st(t, l, a), hn(t, l, a));
    }
  };
  function Yo(l, t, a, e, n, u, i) {
    return l = l.stateNode, typeof l.shouldComponentUpdate == "function" ? l.shouldComponentUpdate(e, u, i) : t.prototype && t.prototype.isPureReactComponent ? !nn(a, e) || !nn(n, u) : !0;
  }
  function qo(l, t, a, e) {
    l = t.state, typeof t.componentWillReceiveProps == "function" && t.componentWillReceiveProps(a, e), typeof t.UNSAFE_componentWillReceiveProps == "function" && t.UNSAFE_componentWillReceiveProps(a, e), t.state !== l && Nc.enqueueReplaceState(t, t.state, null);
  }
  function wa(l, t) {
    var a = t;
    if ("ref" in t) {
      a = {};
      for (var e in t)
        e !== "ref" && (a[e] = t[e]);
    }
    if (l = l.defaultProps) {
      a === t && (a = L({}, a));
      for (var n in l)
        a[n] === void 0 && (a[n] = l[n]);
    }
    return a;
  }
  function Go(l) {
    iu(l);
  }
  function Xo(l) {
    console.error(l);
  }
  function Qo(l) {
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
  function Zo(l, t, a) {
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
  function _c(l, t, a) {
    return a = da(a), a.tag = 3, a.payload = { element: null }, a.callback = function() {
      Uu(l, t);
    }, a;
  }
  function Vo(l) {
    return l = da(l), l.tag = 3, l;
  }
  function Ko(l, t, a, e) {
    var n = a.type.getDerivedStateFromError;
    if (typeof n == "function") {
      var u = e.value;
      l.payload = function() {
        return n(u);
      }, l.callback = function() {
        Zo(t, a, e);
      };
    }
    var i = a.stateNode;
    i !== null && typeof i.componentDidCatch == "function" && (l.callback = function() {
      Zo(t, a, e), typeof n != "function" && (ba === null ? ba = /* @__PURE__ */ new Set([this]) : ba.add(this));
      var c = e.stack;
      this.componentDidCatch(e.value, {
        componentStack: c !== null ? c : ""
      });
    });
  }
  function Eh(l, t, a, e, n) {
    if (a.flags |= 32768, e !== null && typeof e == "object" && typeof e.then == "function") {
      if (t = a.alternate, t !== null && pe(
        t,
        a,
        n,
        !0
      ), a = vt.current, a !== null) {
        switch (a.tag) {
          case 31:
          case 13:
            return Ot === null ? Xu() : a.alternate === null && zl === 0 && (zl = 3), a.flags &= -257, a.flags |= 65536, a.lanes = n, e === yu ? a.flags |= 16384 : (t = a.updateQueue, t === null ? a.updateQueue = /* @__PURE__ */ new Set([e]) : t.add(e), Ic(l, e, n)), !1;
          case 22:
            return a.flags |= 65536, e === yu ? a.flags |= 16384 : (t = a.updateQueue, t === null ? (t = {
              transitions: null,
              markerInstances: null,
              retryQueue: /* @__PURE__ */ new Set([e])
            }, a.updateQueue = t) : (a = t.retryQueue, a === null ? t.retryQueue = /* @__PURE__ */ new Set([e]) : a.add(e)), Ic(l, e, n)), !1;
        }
        throw Error(o(435, a.tag));
      }
      return Ic(l, e, n), Xu(), !1;
    }
    if (ll)
      return t = vt.current, t !== null ? ((t.flags & 65536) === 0 && (t.flags |= 256), t.flags |= 65536, t.lanes = n, e !== wi && (l = Error(o(422), { cause: e }), fn(Tt(l, a)))) : (e !== wi && (t = Error(o(423), {
        cause: e
      }), fn(
        Tt(t, a)
      )), l = l.current.alternate, l.flags |= 65536, n &= -n, l.lanes |= n, e = Tt(e, a), n = _c(
        l.stateNode,
        e,
        n
      ), ec(l, n), zl !== 4 && (zl = 2)), !1;
    var u = Error(o(520), { cause: e });
    if (u = Tt(u, a), _n === null ? _n = [u] : _n.push(u), zl !== 4 && (zl = 2), t === null) return !0;
    e = Tt(e, a), a = t;
    do {
      switch (a.tag) {
        case 3:
          return a.flags |= 65536, l = n & -n, a.lanes |= l, l = _c(a.stateNode, e, l), ec(a, l), !1;
        case 1:
          if (t = a.type, u = a.stateNode, (a.flags & 128) === 0 && (typeof t.getDerivedStateFromError == "function" || u !== null && typeof u.componentDidCatch == "function" && (ba === null || !ba.has(u))))
            return a.flags |= 65536, n &= -n, a.lanes |= n, n = Vo(n), Ko(
              n,
              l,
              a,
              e
            ), ec(a, n), !1;
      }
      a = a.return;
    } while (a !== null);
    return !1;
  }
  var Oc = Error(o(461)), Ml = !1;
  function Jl(l, t, a, e) {
    t.child = l === null ? ks(t, null, a, e) : Va(
      t,
      l.child,
      a,
      e
    );
  }
  function wo(l, t, a, e, n) {
    a = a.render;
    var u = t.ref;
    if ("ref" in e) {
      var i = {};
      for (var c in e)
        c !== "ref" && (i[c] = e[c]);
    } else i = e;
    return Ga(t), e = sc(
      l,
      t,
      a,
      i,
      u,
      n
    ), c = oc(), l !== null && !Ml ? (rc(l, t, n), Wt(l, t, n)) : (ll && c && Vi(t), t.flags |= 1, Jl(l, t, e, n), t.child);
  }
  function Jo(l, t, a, e, n) {
    if (l === null) {
      var u = a.type;
      return typeof u == "function" && !Xi(u) && u.defaultProps === void 0 && a.compare === null ? (t.tag = 15, t.type = u, ko(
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
    if (u = l.child, !Lc(l, n)) {
      var i = u.memoizedProps;
      if (a = a.compare, a = a !== null ? a : nn, a(i, e) && l.ref === t.ref)
        return Wt(l, t, n);
    }
    return t.flags |= 1, l = Zt(u, e), l.ref = t.ref, l.return = t, t.child = l;
  }
  function ko(l, t, a, e, n) {
    if (l !== null) {
      var u = l.memoizedProps;
      if (nn(u, e) && l.ref === t.ref)
        if (Ml = !1, t.pendingProps = e = u, Lc(l, n))
          (l.flags & 131072) !== 0 && (Ml = !0);
        else
          return t.lanes = l.lanes, Wt(l, t, n);
    }
    return Uc(
      l,
      t,
      a,
      e,
      n
    );
  }
  function Wo(l, t, a, e) {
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
        return $o(
          l,
          t,
          u,
          a,
          e
        );
      }
      if ((a & 536870912) !== 0)
        t.memoizedState = { baseLanes: 0, cachePool: null }, l !== null && mu(
          t,
          u !== null ? u.cachePool : null
        ), u !== null ? Fs(t, u) : uc(), Is(t);
      else
        return e = t.lanes = 536870912, $o(
          l,
          t,
          u !== null ? u.baseLanes | a : a,
          a,
          e
        );
    } else
      u !== null ? (mu(t, u.cachePool), Fs(t, u), va(), t.memoizedState = null) : (l !== null && mu(t, null), uc(), va());
    return Jl(l, t, n, a), t.child;
  }
  function Sn(l, t) {
    return l !== null && l.tag === 22 || t.stateNode !== null || (t.stateNode = {
      _visibility: 1,
      _pendingMarkers: null,
      _retryCache: null,
      _transitions: null
    }), t.sibling;
  }
  function $o(l, t, a, e, n) {
    var u = Pi();
    return u = u === null ? null : { parent: Ul._currentValue, pool: u }, t.memoizedState = {
      baseLanes: a,
      cachePool: u
    }, l !== null && mu(t, null), uc(), Is(t), l !== null && pe(l, t, e, !0), t.childLanes = n, null;
  }
  function Du(l, t) {
    return t = Ru(
      { mode: t.mode, children: t.children },
      l.mode
    ), t.ref = l.ref, l.child = t, t.return = l, t;
  }
  function Fo(l, t, a) {
    return Va(t, l.child, null, a), l = Du(t, t.pendingProps), l.flags |= 2, yt(t), t.memoizedState = null, l;
  }
  function xh(l, t, a) {
    var e = t.pendingProps, n = (t.flags & 128) !== 0;
    if (t.flags &= -129, l === null) {
      if (ll) {
        if (e.mode === "hidden")
          return l = Du(t, e), t.lanes = 536870912, Sn(null, l);
        if (cc(t), (l = Sl) ? (l = sd(
          l,
          _t
        ), l = l !== null && l.data === "&" ? l : null, l !== null && (t.memoizedState = {
          dehydrated: l,
          treeContext: ca !== null ? { id: Ht, overflow: Lt } : null,
          retryLane: 536870912,
          hydrationErrors: null
        }, a = Cs(l), a.return = t, t.child = a, Kl = t, Sl = null)) : l = null, l === null) throw sa(t);
        return t.lanes = 536870912, null;
      }
      return Du(t, e);
    }
    var u = l.memoizedState;
    if (u !== null) {
      var i = u.dehydrated;
      if (cc(t), n)
        if (t.flags & 256)
          t.flags &= -257, t = Fo(
            l,
            t,
            a
          );
        else if (t.memoizedState !== null)
          t.child = l.child, t.flags |= 128, t = null;
        else throw Error(o(558));
      else if (Ml || pe(l, t, a, !1), n = (a & l.childLanes) !== 0, Ml || n) {
        if (e = pl, e !== null && (i = Gf(e, a), i !== 0 && i !== u.retryLane))
          throw u.retryLane = i, La(l, i), st(e, l, i), Oc;
        Xu(), t = Fo(
          l,
          t,
          a
        );
      } else
        l = u.treeContext, Sl = Ut(i.nextSibling), Kl = t, ll = !0, fa = null, _t = !1, l !== null && Ls(t, l), t = Du(t, e), t.flags |= 4096;
      return t;
    }
    return l = Zt(l.child, {
      mode: e.mode,
      children: e.children
    }), l.ref = t.ref, t.child = l, l.return = t, l;
  }
  function Mu(l, t) {
    var a = t.ref;
    if (a === null)
      l !== null && l.ref !== null && (t.flags |= 4194816);
    else {
      if (typeof a != "function" && typeof a != "object")
        throw Error(o(284));
      (l === null || l.ref !== a) && (t.flags |= 4194816);
    }
  }
  function Uc(l, t, a, e, n) {
    return Ga(t), a = sc(
      l,
      t,
      a,
      e,
      void 0,
      n
    ), e = oc(), l !== null && !Ml ? (rc(l, t, n), Wt(l, t, n)) : (ll && e && Vi(t), t.flags |= 1, Jl(l, t, a, n), t.child);
  }
  function Io(l, t, a, e, n, u) {
    return Ga(t), t.updateQueue = null, a = lo(
      t,
      e,
      a,
      n
    ), Ps(l), e = oc(), l !== null && !Ml ? (rc(l, t, u), Wt(l, t, u)) : (ll && e && Vi(t), t.flags |= 1, Jl(l, t, a, u), t.child);
  }
  function Po(l, t, a, e, n) {
    if (Ga(t), t.stateNode === null) {
      var u = he, i = a.contextType;
      typeof i == "object" && i !== null && (u = wl(i)), u = new a(e, u), t.memoizedState = u.state !== null && u.state !== void 0 ? u.state : null, u.updater = Nc, t.stateNode = u, u._reactInternals = t, u = t.stateNode, u.props = e, u.state = t.memoizedState, u.refs = {}, tc(t), i = a.contextType, u.context = typeof i == "object" && i !== null ? wl(i) : he, u.state = t.memoizedState, i = a.getDerivedStateFromProps, typeof i == "function" && (zc(
        t,
        a,
        i,
        e
      ), u.state = t.memoizedState), typeof a.getDerivedStateFromProps == "function" || typeof u.getSnapshotBeforeUpdate == "function" || typeof u.UNSAFE_componentWillMount != "function" && typeof u.componentWillMount != "function" || (i = u.state, typeof u.componentWillMount == "function" && u.componentWillMount(), typeof u.UNSAFE_componentWillMount == "function" && u.UNSAFE_componentWillMount(), i !== u.state && Nc.enqueueReplaceState(u, u.state, null), vn(t, e, u, n), mn(), u.state = t.memoizedState), typeof u.componentDidMount == "function" && (t.flags |= 4194308), e = !0;
    } else if (l === null) {
      u = t.stateNode;
      var c = t.memoizedProps, s = wa(a, c);
      u.props = s;
      var y = u.context, x = a.contextType;
      i = he, typeof x == "object" && x !== null && (i = wl(x));
      var z = a.getDerivedStateFromProps;
      x = typeof z == "function" || typeof u.getSnapshotBeforeUpdate == "function", c = t.pendingProps !== c, x || typeof u.UNSAFE_componentWillReceiveProps != "function" && typeof u.componentWillReceiveProps != "function" || (c || y !== i) && qo(
        t,
        u,
        e,
        i
      ), ra = !1;
      var g = t.memoizedState;
      u.state = g, vn(t, e, u, n), mn(), y = t.memoizedState, c || g !== y || ra ? (typeof z == "function" && (zc(
        t,
        a,
        z,
        e
      ), y = t.memoizedState), (s = ra || Yo(
        t,
        a,
        s,
        e,
        g,
        y,
        i
      )) ? (x || typeof u.UNSAFE_componentWillMount != "function" && typeof u.componentWillMount != "function" || (typeof u.componentWillMount == "function" && u.componentWillMount(), typeof u.UNSAFE_componentWillMount == "function" && u.UNSAFE_componentWillMount()), typeof u.componentDidMount == "function" && (t.flags |= 4194308)) : (typeof u.componentDidMount == "function" && (t.flags |= 4194308), t.memoizedProps = e, t.memoizedState = y), u.props = e, u.state = y, u.context = i, e = s) : (typeof u.componentDidMount == "function" && (t.flags |= 4194308), e = !1);
    } else {
      u = t.stateNode, ac(l, t), i = t.memoizedProps, x = wa(a, i), u.props = x, z = t.pendingProps, g = u.context, y = a.contextType, s = he, typeof y == "object" && y !== null && (s = wl(y)), c = a.getDerivedStateFromProps, (y = typeof c == "function" || typeof u.getSnapshotBeforeUpdate == "function") || typeof u.UNSAFE_componentWillReceiveProps != "function" && typeof u.componentWillReceiveProps != "function" || (i !== z || g !== s) && qo(
        t,
        u,
        e,
        s
      ), ra = !1, g = t.memoizedState, u.state = g, vn(t, e, u, n), mn();
      var b = t.memoizedState;
      i !== z || g !== b || ra || l !== null && l.dependencies !== null && du(l.dependencies) ? (typeof c == "function" && (zc(
        t,
        a,
        c,
        e
      ), b = t.memoizedState), (x = ra || Yo(
        t,
        a,
        x,
        e,
        g,
        b,
        s
      ) || l !== null && l.dependencies !== null && du(l.dependencies)) ? (y || typeof u.UNSAFE_componentWillUpdate != "function" && typeof u.componentWillUpdate != "function" || (typeof u.componentWillUpdate == "function" && u.componentWillUpdate(e, b, s), typeof u.UNSAFE_componentWillUpdate == "function" && u.UNSAFE_componentWillUpdate(
        e,
        b,
        s
      )), typeof u.componentDidUpdate == "function" && (t.flags |= 4), typeof u.getSnapshotBeforeUpdate == "function" && (t.flags |= 1024)) : (typeof u.componentDidUpdate != "function" || i === l.memoizedProps && g === l.memoizedState || (t.flags |= 4), typeof u.getSnapshotBeforeUpdate != "function" || i === l.memoizedProps && g === l.memoizedState || (t.flags |= 1024), t.memoizedProps = e, t.memoizedState = b), u.props = e, u.state = b, u.context = s, e = x) : (typeof u.componentDidUpdate != "function" || i === l.memoizedProps && g === l.memoizedState || (t.flags |= 4), typeof u.getSnapshotBeforeUpdate != "function" || i === l.memoizedProps && g === l.memoizedState || (t.flags |= 1024), e = !1);
    }
    return u = e, Mu(l, t), e = (t.flags & 128) !== 0, u || e ? (u = t.stateNode, a = e && typeof a.getDerivedStateFromError != "function" ? null : u.render(), t.flags |= 1, l !== null && e ? (t.child = Va(
      t,
      l.child,
      null,
      n
    ), t.child = Va(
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
  function lr(l, t, a, e) {
    return Ya(), t.flags |= 256, Jl(l, t, a, e), t.child;
  }
  var Dc = {
    dehydrated: null,
    treeContext: null,
    retryLane: 0,
    hydrationErrors: null
  };
  function Mc(l) {
    return { baseLanes: l, cachePool: Qs() };
  }
  function Rc(l, t, a) {
    return l = l !== null ? l.childLanes & ~a : 0, t && (l |= gt), l;
  }
  function tr(l, t, a) {
    var e = t.pendingProps, n = !1, u = (t.flags & 128) !== 0, i;
    if ((i = u) || (i = l !== null && l.memoizedState === null ? !1 : (Nl.current & 2) !== 0), i && (n = !0, t.flags &= -129), i = (t.flags & 32) !== 0, t.flags &= -33, l === null) {
      if (ll) {
        if (n ? ma(t) : va(), (l = Sl) ? (l = sd(
          l,
          _t
        ), l = l !== null && l.data !== "&" ? l : null, l !== null && (t.memoizedState = {
          dehydrated: l,
          treeContext: ca !== null ? { id: Ht, overflow: Lt } : null,
          retryLane: 536870912,
          hydrationErrors: null
        }, a = Cs(l), a.return = t, t.child = a, Kl = t, Sl = null)) : l = null, l === null) throw sa(t);
        return vf(l) ? t.lanes = 32 : t.lanes = 536870912, null;
      }
      var c = e.children;
      return e = e.fallback, n ? (va(), n = t.mode, c = Ru(
        { mode: "hidden", children: c },
        n
      ), e = Ba(
        e,
        n,
        a,
        null
      ), c.return = t, e.return = t, c.sibling = e, t.child = c, e = t.child, e.memoizedState = Mc(a), e.childLanes = Rc(
        l,
        i,
        a
      ), t.memoizedState = Dc, Sn(null, e)) : (ma(t), Cc(t, c));
    }
    var s = l.memoizedState;
    if (s !== null && (c = s.dehydrated, c !== null)) {
      if (u)
        t.flags & 256 ? (ma(t), t.flags &= -257, t = jc(
          l,
          t,
          a
        )) : t.memoizedState !== null ? (va(), t.child = l.child, t.flags |= 128, t = null) : (va(), c = e.fallback, n = t.mode, e = Ru(
          { mode: "visible", children: e.children },
          n
        ), c = Ba(
          c,
          n,
          a,
          null
        ), c.flags |= 2, e.return = t, c.return = t, e.sibling = c, t.child = e, Va(
          t,
          l.child,
          null,
          a
        ), e = t.child, e.memoizedState = Mc(a), e.childLanes = Rc(
          l,
          i,
          a
        ), t.memoizedState = Dc, t = Sn(null, e));
      else if (ma(t), vf(c)) {
        if (i = c.nextSibling && c.nextSibling.dataset, i) var y = i.dgst;
        i = y, e = Error(o(419)), e.stack = "", e.digest = i, fn({ value: e, source: null, stack: null }), t = jc(
          l,
          t,
          a
        );
      } else if (Ml || pe(l, t, a, !1), i = (a & l.childLanes) !== 0, Ml || i) {
        if (i = pl, i !== null && (e = Gf(i, a), e !== 0 && e !== s.retryLane))
          throw s.retryLane = e, La(l, e), st(i, l, e), Oc;
        mf(c) || Xu(), t = jc(
          l,
          t,
          a
        );
      } else
        mf(c) ? (t.flags |= 192, t.child = l.child, t = null) : (l = s.treeContext, Sl = Ut(
          c.nextSibling
        ), Kl = t, ll = !0, fa = null, _t = !1, l !== null && Ls(t, l), t = Cc(
          t,
          e.children
        ), t.flags |= 4096);
      return t;
    }
    return n ? (va(), c = e.fallback, n = t.mode, s = l.child, y = s.sibling, e = Zt(s, {
      mode: "hidden",
      children: e.children
    }), e.subtreeFlags = s.subtreeFlags & 65011712, y !== null ? c = Zt(
      y,
      c
    ) : (c = Ba(
      c,
      n,
      a,
      null
    ), c.flags |= 2), c.return = t, e.return = t, e.sibling = c, t.child = e, Sn(null, e), e = t.child, c = l.child.memoizedState, c === null ? c = Mc(a) : (n = c.cachePool, n !== null ? (s = Ul._currentValue, n = n.parent !== s ? { parent: s, pool: s } : n) : n = Qs(), c = {
      baseLanes: c.baseLanes | a,
      cachePool: n
    }), e.memoizedState = c, e.childLanes = Rc(
      l,
      i,
      a
    ), t.memoizedState = Dc, Sn(l.child, e)) : (ma(t), a = l.child, l = a.sibling, a = Zt(a, {
      mode: "visible",
      children: e.children
    }), a.return = t, a.sibling = null, l !== null && (i = t.deletions, i === null ? (t.deletions = [l], t.flags |= 16) : i.push(l)), t.child = a, t.memoizedState = null, a);
  }
  function Cc(l, t) {
    return t = Ru(
      { mode: "visible", children: t },
      l.mode
    ), t.return = l, l.child = t;
  }
  function Ru(l, t) {
    return l = mt(22, l, null, t), l.lanes = 0, l;
  }
  function jc(l, t, a) {
    return Va(t, l.child, null, a), l = Cc(
      t,
      t.pendingProps.children
    ), l.flags |= 2, t.memoizedState = null, l;
  }
  function ar(l, t, a) {
    l.lanes |= t;
    var e = l.alternate;
    e !== null && (e.lanes |= t), Wi(l.return, t, a);
  }
  function Hc(l, t, a, e, n, u) {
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
  function er(l, t, a) {
    var e = t.pendingProps, n = e.revealOrder, u = e.tail;
    e = e.children;
    var i = Nl.current, c = (i & 2) !== 0;
    if (c ? (i = i & 1 | 2, t.flags |= 128) : i &= 1, O(Nl, i), Jl(l, t, e, a), e = ll ? cn : 0, !c && l !== null && (l.flags & 128) !== 0)
      l: for (l = t.child; l !== null; ) {
        if (l.tag === 13)
          l.memoizedState !== null && ar(l, a, t);
        else if (l.tag === 19)
          ar(l, a, t);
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
        a = n, a === null ? (n = t.child, t.child = null) : (n = a.sibling, a.sibling = null), Hc(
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
        Hc(
          t,
          !0,
          a,
          null,
          u,
          e
        );
        break;
      case "together":
        Hc(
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
    if (l !== null && (t.dependencies = l.dependencies), ga |= t.lanes, (a & t.childLanes) === 0)
      if (l !== null) {
        if (pe(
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
  function Lc(l, t) {
    return (l.lanes & t) !== 0 ? !0 : (l = l.dependencies, !!(l !== null && du(l)));
  }
  function Ah(l, t, a) {
    switch (t.tag) {
      case 3:
        Zl(t, t.stateNode.containerInfo), oa(t, Ul, l.memoizedState.cache), Ya();
        break;
      case 27:
      case 5:
        St(t);
        break;
      case 4:
        Zl(t, t.stateNode.containerInfo);
        break;
      case 10:
        oa(
          t,
          t.type,
          t.memoizedProps.value
        );
        break;
      case 31:
        if (t.memoizedState !== null)
          return t.flags |= 128, cc(t), null;
        break;
      case 13:
        var e = t.memoizedState;
        if (e !== null)
          return e.dehydrated !== null ? (ma(t), t.flags |= 128, null) : (a & t.child.childLanes) !== 0 ? tr(l, t, a) : (ma(t), l = Wt(
            l,
            t,
            a
          ), l !== null ? l.sibling : null);
        ma(t);
        break;
      case 19:
        var n = (l.flags & 128) !== 0;
        if (e = (a & t.childLanes) !== 0, e || (pe(
          l,
          t,
          a,
          !1
        ), e = (a & t.childLanes) !== 0), n) {
          if (e)
            return er(
              l,
              t,
              a
            );
          t.flags |= 128;
        }
        if (n = t.memoizedState, n !== null && (n.rendering = null, n.tail = null, n.lastEffect = null), O(Nl, Nl.current), e) break;
        return null;
      case 22:
        return t.lanes = 0, Wo(
          l,
          t,
          a,
          t.pendingProps
        );
      case 24:
        oa(t, Ul, l.memoizedState.cache);
    }
    return Wt(l, t, a);
  }
  function nr(l, t, a) {
    if (l !== null)
      if (l.memoizedProps !== t.pendingProps)
        Ml = !0;
      else {
        if (!Lc(l, a) && (t.flags & 128) === 0)
          return Ml = !1, Ah(
            l,
            t,
            a
          );
        Ml = (l.flags & 131072) !== 0;
      }
    else
      Ml = !1, ll && (t.flags & 1048576) !== 0 && Hs(t, cn, t.index);
    switch (t.lanes = 0, t.tag) {
      case 16:
        l: {
          var e = t.pendingProps;
          if (l = Qa(t.elementType), t.type = l, typeof l == "function")
            Xi(l) ? (e = wa(l, e), t.tag = 1, t = Po(
              null,
              t,
              l,
              e,
              a
            )) : (t.tag = 0, t = Uc(
              null,
              t,
              l,
              e,
              a
            ));
          else {
            if (l != null) {
              var n = l.$$typeof;
              if (n === Xl) {
                t.tag = 11, t = wo(
                  null,
                  t,
                  l,
                  e,
                  a
                );
                break l;
              } else if (n === X) {
                t.tag = 14, t = Jo(
                  null,
                  t,
                  l,
                  e,
                  a
                );
                break l;
              }
            }
            throw t = at(l) || l, Error(o(306, t, ""));
          }
        }
        return t;
      case 0:
        return Uc(
          l,
          t,
          t.type,
          t.pendingProps,
          a
        );
      case 1:
        return e = t.type, n = wa(
          e,
          t.pendingProps
        ), Po(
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
          n = u.element, ac(l, t), vn(t, e, null, a);
          var i = t.memoizedState;
          if (e = i.cache, oa(t, Ul, e), e !== u.cache && $i(
            t,
            [Ul],
            a,
            !0
          ), mn(), e = i.element, u.isDehydrated)
            if (u = {
              element: e,
              isDehydrated: !1,
              cache: i.cache
            }, t.updateQueue.baseState = u, t.memoizedState = u, t.flags & 256) {
              t = lr(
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
              ), fn(n), t = lr(
                l,
                t,
                e,
                a
              );
              break l;
            } else
              for (l = t.stateNode.containerInfo, l.nodeType === 9 ? l = l.body : l = l.nodeName === "HTML" ? l.ownerDocument.body : l, Sl = Ut(l.firstChild), Kl = t, ll = !0, fa = null, _t = !0, a = ks(
                t,
                null,
                e,
                a
              ), t.child = a; a; )
                a.flags = a.flags & -3 | 4096, a = a.sibling;
          else {
            if (Ya(), e === n) {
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
        return Mu(l, t), l === null ? (a = vd(
          t.type,
          null,
          t.pendingProps,
          null
        )) ? t.memoizedState = a : ll || (a = t.type, l = t.pendingProps, e = ku(
          k.current
        ).createElement(a), e[Vl] = t, e[et] = l, kl(e, a, l), ql(e), t.stateNode = e) : t.memoizedState = vd(
          t.type,
          l.memoizedProps,
          t.pendingProps,
          l.memoizedState
        ), null;
      case 27:
        return St(t), l === null && ll && (e = t.stateNode = dd(
          t.type,
          t.pendingProps,
          k.current
        ), Kl = t, _t = !0, n = Sl, Aa(t.type) ? (yf = n, Sl = Ut(e.firstChild)) : Sl = n), Jl(
          l,
          t,
          t.pendingProps.children,
          a
        ), Mu(l, t), l === null && (t.flags |= 4194304), t.child;
      case 5:
        return l === null && ll && ((n = e = Sl) && (e = Ph(
          e,
          t.type,
          t.pendingProps,
          _t
        ), e !== null ? (t.stateNode = e, Kl = t, Sl = Ut(e.firstChild), _t = !1, n = !0) : n = !1), n || sa(t)), St(t), n = t.type, u = t.pendingProps, i = l !== null ? l.memoizedProps : null, e = u.children, rf(n, u) ? e = null : i !== null && rf(n, i) && (t.flags |= 32), t.memoizedState !== null && (n = sc(
          l,
          t,
          mh,
          null,
          null,
          a
        ), Hn._currentValue = n), Mu(l, t), Jl(l, t, e, a), t.child;
      case 6:
        return l === null && ll && ((l = a = Sl) && (a = lm(
          a,
          t.pendingProps,
          _t
        ), a !== null ? (t.stateNode = a, Kl = t, Sl = null, l = !0) : l = !1), l || sa(t)), null;
      case 13:
        return tr(l, t, a);
      case 4:
        return Zl(
          t,
          t.stateNode.containerInfo
        ), e = t.pendingProps, l === null ? t.child = Va(
          t,
          null,
          e,
          a
        ) : Jl(l, t, e, a), t.child;
      case 11:
        return wo(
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
        return e = t.pendingProps, oa(t, t.type, e.value), Jl(l, t, e.children, a), t.child;
      case 9:
        return n = t.type._context, e = t.pendingProps.children, Ga(t), n = wl(n), e = e(n), t.flags |= 1, Jl(l, t, e, a), t.child;
      case 14:
        return Jo(
          l,
          t,
          t.type,
          t.pendingProps,
          a
        );
      case 15:
        return ko(
          l,
          t,
          t.type,
          t.pendingProps,
          a
        );
      case 19:
        return er(l, t, a);
      case 31:
        return xh(l, t, a);
      case 22:
        return Wo(
          l,
          t,
          a,
          t.pendingProps
        );
      case 24:
        return Ga(t), e = wl(Ul), l === null ? (n = Pi(), n === null && (n = pl, u = Fi(), n.pooledCache = u, u.refCount++, u !== null && (n.pooledCacheLanes |= a), n = u), t.memoizedState = { parent: e, cache: n }, tc(t), oa(t, Ul, n)) : ((l.lanes & a) !== 0 && (ac(l, t), vn(t, null, null, a), mn()), n = l.memoizedState, u = t.memoizedState, n.parent !== e ? (n = { parent: e, cache: e }, t.memoizedState = n, t.lanes === 0 && (t.memoizedState = t.updateQueue.baseState = n), oa(t, Ul, e)) : (e = u.cache, oa(t, Ul, e), e !== n.cache && $i(
          t,
          [Ul],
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
        else if (Mr()) l.flags |= 8192;
        else
          throw Za = yu, lc;
    } else l.flags &= -16777217;
  }
  function ur(l, t) {
    if (t.type !== "stylesheet" || (t.state.loading & 4) !== 0)
      l.flags &= -16777217;
    else if (l.flags |= 16777216, !Sd(t))
      if (Mr()) l.flags |= 8192;
      else
        throw Za = yu, lc;
  }
  function Cu(l, t) {
    t !== null && (l.flags |= 4), l.flags & 16384 && (t = l.tag !== 22 ? Bf() : 536870912, l.lanes |= t, Ue |= t);
  }
  function En(l, t) {
    if (!ll)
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
  function Th(l, t, a) {
    var e = t.pendingProps;
    switch (Ki(t), t.tag) {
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
        return a = t.stateNode, e = null, l !== null && (e = l.memoizedState.cache), t.memoizedState.cache !== e && (t.flags |= 2048), wt(Ul), cl(), a.pendingContext && (a.context = a.pendingContext, a.pendingContext = null), (l === null || l.child === null) && (ye(t) ? $t(t) : l === null || l.memoizedState.isDehydrated && (t.flags & 256) === 0 || (t.flags |= 1024, Ji())), El(t), null;
      case 26:
        var n = t.type, u = t.memoizedState;
        return l === null ? ($t(t), u !== null ? (El(t), ur(t, u)) : (El(t), Bc(
          t,
          n,
          null,
          e,
          a
        ))) : u ? u !== l.memoizedState ? ($t(t), El(t), ur(t, u)) : (El(t), t.flags &= -16777217) : (l = l.memoizedProps, l !== e && $t(t), El(t), Bc(
          t,
          n,
          l,
          e,
          a
        )), null;
      case 27:
        if (Ua(t), a = k.current, n = t.type, l !== null && t.stateNode != null)
          l.memoizedProps !== e && $t(t);
        else {
          if (!e) {
            if (t.stateNode === null)
              throw Error(o(166));
            return El(t), null;
          }
          l = R.current, ye(t) ? Bs(t) : (l = dd(n, e, a), t.stateNode = l, $t(t));
        }
        return El(t), null;
      case 5:
        if (Ua(t), n = t.type, l !== null && t.stateNode != null)
          l.memoizedProps !== e && $t(t);
        else {
          if (!e) {
            if (t.stateNode === null)
              throw Error(o(166));
            return El(t), null;
          }
          if (u = R.current, ye(t))
            Bs(t);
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
            u[Vl] = t, u[et] = e;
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
          if (l = k.current, ye(t)) {
            if (l = t.stateNode, a = t.memoizedProps, e = null, n = Kl, n !== null)
              switch (n.tag) {
                case 27:
                case 5:
                  e = n.memoizedProps;
              }
            l[Vl] = t, l = !!(l.nodeValue === a || e !== null && e.suppressHydrationWarning === !0 || td(l.nodeValue, a)), l || sa(t, !0);
          } else
            l = ku(l).createTextNode(
              e
            ), l[Vl] = t, t.stateNode = l;
        }
        return El(t), null;
      case 31:
        if (a = t.memoizedState, l === null || l.memoizedState !== null) {
          if (e = ye(t), a !== null) {
            if (l === null) {
              if (!e) throw Error(o(318));
              if (l = t.memoizedState, l = l !== null ? l.dehydrated : null, !l) throw Error(o(557));
              l[Vl] = t;
            } else
              Ya(), (t.flags & 128) === 0 && (t.memoizedState = null), t.flags |= 4;
            El(t), l = !1;
          } else
            a = Ji(), l !== null && l.memoizedState !== null && (l.memoizedState.hydrationErrors = a), l = !0;
          if (!l)
            return t.flags & 256 ? (yt(t), t) : (yt(t), null);
          if ((t.flags & 128) !== 0)
            throw Error(o(558));
        }
        return El(t), null;
      case 13:
        if (e = t.memoizedState, l === null || l.memoizedState !== null && l.memoizedState.dehydrated !== null) {
          if (n = ye(t), e !== null && e.dehydrated !== null) {
            if (l === null) {
              if (!n) throw Error(o(318));
              if (n = t.memoizedState, n = n !== null ? n.dehydrated : null, !n) throw Error(o(317));
              n[Vl] = t;
            } else
              Ya(), (t.flags & 128) === 0 && (t.memoizedState = null), t.flags |= 4;
            El(t), n = !1;
          } else
            n = Ji(), l !== null && l.memoizedState !== null && (l.memoizedState.hydrationErrors = n), n = !0;
          if (!n)
            return t.flags & 256 ? (yt(t), t) : (yt(t), null);
        }
        return yt(t), (t.flags & 128) !== 0 ? (t.lanes = a, t) : (a = e !== null, l = l !== null && l.memoizedState !== null, a && (e = t.child, n = null, e.alternate !== null && e.alternate.memoizedState !== null && e.alternate.memoizedState.cachePool !== null && (n = e.alternate.memoizedState.cachePool.pool), u = null, e.memoizedState !== null && e.memoizedState.cachePool !== null && (u = e.memoizedState.cachePool.pool), u !== n && (e.flags |= 2048)), a !== l && a && (t.child.flags |= 8192), Cu(t, t.updateQueue), El(t), null);
      case 4:
        return cl(), l === null && uf(t.stateNode.containerInfo), El(t), null;
      case 10:
        return wt(t.type), El(t), null;
      case 19:
        if (N(Nl), e = t.memoizedState, e === null) return El(t), null;
        if (n = (t.flags & 128) !== 0, u = e.rendering, u === null)
          if (n) En(e, !1);
          else {
            if (zl !== 0 || l !== null && (l.flags & 128) !== 0)
              for (l = t.child; l !== null; ) {
                if (u = Su(l), u !== null) {
                  for (t.flags |= 128, En(e, !1), l = u.updateQueue, t.updateQueue = l, Cu(t, l), t.subtreeFlags = 0, l = a, a = t.child; a !== null; )
                    Rs(a, l), a = a.sibling;
                  return O(
                    Nl,
                    Nl.current & 1 | 2
                  ), ll && Vt(t, e.treeForkCount), t.child;
                }
                l = l.sibling;
              }
            e.tail !== null && H() > Yu && (t.flags |= 128, n = !0, En(e, !1), t.lanes = 4194304);
          }
        else {
          if (!n)
            if (l = Su(u), l !== null) {
              if (t.flags |= 128, n = !0, l = l.updateQueue, t.updateQueue = l, Cu(t, l), En(e, !0), e.tail === null && e.tailMode === "hidden" && !u.alternate && !ll)
                return El(t), null;
            } else
              2 * H() - e.renderingStartTime > Yu && a !== 536870912 && (t.flags |= 128, n = !0, En(e, !1), t.lanes = 4194304);
          e.isBackwards ? (u.sibling = t.child, t.child = u) : (l = e.last, l !== null ? l.sibling = u : t.child = u, e.last = u);
        }
        return e.tail !== null ? (l = e.tail, e.rendering = l, e.tail = l.sibling, e.renderingStartTime = H(), l.sibling = null, a = Nl.current, O(
          Nl,
          n ? a & 1 | 2 : a & 1
        ), ll && Vt(t, e.treeForkCount), l) : (El(t), null);
      case 22:
      case 23:
        return yt(t), ic(), e = t.memoizedState !== null, l !== null ? l.memoizedState !== null !== e && (t.flags |= 8192) : e && (t.flags |= 8192), e ? (a & 536870912) !== 0 && (t.flags & 128) === 0 && (El(t), t.subtreeFlags & 6 && (t.flags |= 8192)) : El(t), a = t.updateQueue, a !== null && Cu(t, a.retryQueue), a = null, l !== null && l.memoizedState !== null && l.memoizedState.cachePool !== null && (a = l.memoizedState.cachePool.pool), e = null, t.memoizedState !== null && t.memoizedState.cachePool !== null && (e = t.memoizedState.cachePool.pool), e !== a && (t.flags |= 2048), l !== null && N(Xa), null;
      case 24:
        return a = null, l !== null && (a = l.memoizedState.cache), t.memoizedState.cache !== a && (t.flags |= 2048), wt(Ul), El(t), null;
      case 25:
        return null;
      case 30:
        return null;
    }
    throw Error(o(156, t.tag));
  }
  function zh(l, t) {
    switch (Ki(t), t.tag) {
      case 1:
        return l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 3:
        return wt(Ul), cl(), l = t.flags, (l & 65536) !== 0 && (l & 128) === 0 ? (t.flags = l & -65537 | 128, t) : null;
      case 26:
      case 27:
      case 5:
        return Ua(t), null;
      case 31:
        if (t.memoizedState !== null) {
          if (yt(t), t.alternate === null)
            throw Error(o(340));
          Ya();
        }
        return l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 13:
        if (yt(t), l = t.memoizedState, l !== null && l.dehydrated !== null) {
          if (t.alternate === null)
            throw Error(o(340));
          Ya();
        }
        return l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 19:
        return N(Nl), null;
      case 4:
        return cl(), null;
      case 10:
        return wt(t.type), null;
      case 22:
      case 23:
        return yt(t), ic(), l !== null && N(Xa), l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 24:
        return wt(Ul), null;
      case 25:
        return null;
      default:
        return null;
    }
  }
  function ir(l, t) {
    switch (Ki(t), t.tag) {
      case 3:
        wt(Ul), cl();
        break;
      case 26:
      case 27:
      case 5:
        Ua(t);
        break;
      case 4:
        cl();
        break;
      case 31:
        t.memoizedState !== null && yt(t);
        break;
      case 13:
        yt(t);
        break;
      case 19:
        N(Nl);
        break;
      case 10:
        wt(t.type);
        break;
      case 22:
      case 23:
        yt(t), ic(), l !== null && N(Xa);
        break;
      case 24:
        wt(Ul);
    }
  }
  function xn(l, t) {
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
      sl(t, t.return, c);
    }
  }
  function ya(l, t, a) {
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
                sl(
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
      sl(t, t.return, x);
    }
  }
  function cr(l) {
    var t = l.updateQueue;
    if (t !== null) {
      var a = l.stateNode;
      try {
        $s(t, a);
      } catch (e) {
        sl(l, l.return, e);
      }
    }
  }
  function fr(l, t, a) {
    a.props = wa(
      l.type,
      l.memoizedProps
    ), a.state = l.memoizedState;
    try {
      a.componentWillUnmount();
    } catch (e) {
      sl(l, t, e);
    }
  }
  function An(l, t) {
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
      sl(l, t, n);
    }
  }
  function Bt(l, t) {
    var a = l.ref, e = l.refCleanup;
    if (a !== null)
      if (typeof e == "function")
        try {
          e();
        } catch (n) {
          sl(l, t, n);
        } finally {
          l.refCleanup = null, l = l.alternate, l != null && (l.refCleanup = null);
        }
      else if (typeof a == "function")
        try {
          a(null);
        } catch (n) {
          sl(l, t, n);
        }
      else a.current = null;
  }
  function sr(l) {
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
      sl(l, l.return, n);
    }
  }
  function Yc(l, t, a) {
    try {
      var e = l.stateNode;
      Jh(e, l.type, a, t), e[et] = t;
    } catch (n) {
      sl(l, l.return, n);
    }
  }
  function or(l) {
    return l.tag === 5 || l.tag === 3 || l.tag === 26 || l.tag === 27 && Aa(l.type) || l.tag === 4;
  }
  function qc(l) {
    l: for (; ; ) {
      for (; l.sibling === null; ) {
        if (l.return === null || or(l.return)) return null;
        l = l.return;
      }
      for (l.sibling.return = l.return, l = l.sibling; l.tag !== 5 && l.tag !== 6 && l.tag !== 18; ) {
        if (l.tag === 27 && Aa(l.type) || l.flags & 2 || l.child === null || l.tag === 4) continue l;
        l.child.return = l, l = l.child;
      }
      if (!(l.flags & 2)) return l.stateNode;
    }
  }
  function Gc(l, t, a) {
    var e = l.tag;
    if (e === 5 || e === 6)
      l = l.stateNode, t ? (a.nodeType === 9 ? a.body : a.nodeName === "HTML" ? a.ownerDocument.body : a).insertBefore(l, t) : (t = a.nodeType === 9 ? a.body : a.nodeName === "HTML" ? a.ownerDocument.body : a, t.appendChild(l), a = a._reactRootContainer, a != null || t.onclick !== null || (t.onclick = Xt));
    else if (e !== 4 && (e === 27 && Aa(l.type) && (a = l.stateNode, t = null), l = l.child, l !== null))
      for (Gc(l, t, a), l = l.sibling; l !== null; )
        Gc(l, t, a), l = l.sibling;
  }
  function ju(l, t, a) {
    var e = l.tag;
    if (e === 5 || e === 6)
      l = l.stateNode, t ? a.insertBefore(l, t) : a.appendChild(l);
    else if (e !== 4 && (e === 27 && Aa(l.type) && (a = l.stateNode), l = l.child, l !== null))
      for (ju(l, t, a), l = l.sibling; l !== null; )
        ju(l, t, a), l = l.sibling;
  }
  function rr(l) {
    var t = l.stateNode, a = l.memoizedProps;
    try {
      for (var e = l.type, n = t.attributes; n.length; )
        t.removeAttributeNode(n[0]);
      kl(t, e, a), t[Vl] = l, t[et] = a;
    } catch (u) {
      sl(l, l.return, u);
    }
  }
  var Ft = !1, Rl = !1, Xc = !1, dr = typeof WeakSet == "function" ? WeakSet : Set, Gl = null;
  function Nh(l, t) {
    if (l = l.containerInfo, sf = ti, l = As(l), ji(l)) {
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
            var i = 0, c = -1, s = -1, y = 0, x = 0, z = l, g = null;
            t: for (; ; ) {
              for (var b; z !== a || n !== 0 && z.nodeType !== 3 || (c = i + n), z !== u || e !== 0 && z.nodeType !== 3 || (s = i + e), z.nodeType === 3 && (i += z.nodeValue.length), (b = z.firstChild) !== null; )
                g = z, z = b;
              for (; ; ) {
                if (z === l) break t;
                if (g === a && ++y === n && (c = i), g === u && ++x === e && (s = i), (b = z.nextSibling) !== null) break;
                z = g, g = z.parentNode;
              }
              z = b;
            }
            a = c === -1 || s === -1 ? null : { start: c, end: s };
          } else a = null;
        }
      a = a || { start: 0, end: 0 };
    } else a = null;
    for (of = { focusedElem: l, selectionRange: a }, ti = !1, Gl = t; Gl !== null; )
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
                  var D = wa(
                    a.type,
                    n
                  );
                  l = e.getSnapshotBeforeUpdate(
                    D,
                    u
                  ), e.__reactInternalSnapshotBeforeUpdate = l;
                } catch (G) {
                  sl(
                    a,
                    a.return,
                    G
                  );
                }
              }
              break;
            case 3:
              if ((l & 1024) !== 0) {
                if (l = t.stateNode.containerInfo, a = l.nodeType, a === 9)
                  hf(l);
                else if (a === 1)
                  switch (l.nodeName) {
                    case "HEAD":
                    case "HTML":
                    case "BODY":
                      hf(l);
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
  function hr(l, t, a) {
    var e = a.flags;
    switch (a.tag) {
      case 0:
      case 11:
      case 15:
        Pt(l, a), e & 4 && xn(5, a);
        break;
      case 1:
        if (Pt(l, a), e & 4)
          if (l = a.stateNode, t === null)
            try {
              l.componentDidMount();
            } catch (i) {
              sl(a, a.return, i);
            }
          else {
            var n = wa(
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
              sl(
                a,
                a.return,
                i
              );
            }
          }
        e & 64 && cr(a), e & 512 && An(a, a.return);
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
            $s(l, t);
          } catch (i) {
            sl(a, a.return, i);
          }
        }
        break;
      case 27:
        t === null && e & 4 && rr(a);
      case 26:
      case 5:
        Pt(l, a), t === null && e & 4 && sr(a), e & 512 && An(a, a.return);
        break;
      case 12:
        Pt(l, a);
        break;
      case 31:
        Pt(l, a), e & 4 && yr(l, a);
        break;
      case 13:
        Pt(l, a), e & 4 && pr(l, a), e & 64 && (l = a.memoizedState, l !== null && (l = l.dehydrated, l !== null && (a = Hh.bind(
          null,
          a
        ), tm(l, a))));
        break;
      case 22:
        if (e = a.memoizedState !== null || Ft, !e) {
          t = t !== null && t.memoizedState !== null || Rl, n = Ft;
          var u = Rl;
          Ft = e, (Rl = t) && !u ? la(
            l,
            a,
            (a.subtreeFlags & 8772) !== 0
          ) : Pt(l, a), Ft = n, Rl = u;
        }
        break;
      case 30:
        break;
      default:
        Pt(l, a);
    }
  }
  function mr(l) {
    var t = l.alternate;
    t !== null && (l.alternate = null, mr(t)), l.child = null, l.deletions = null, l.sibling = null, l.tag === 5 && (t = l.stateNode, t !== null && pi(t)), l.stateNode = null, l.return = null, l.dependencies = null, l.memoizedProps = null, l.memoizedState = null, l.pendingProps = null, l.stateNode = null, l.updateQueue = null;
  }
  var xl = null, ut = !1;
  function It(l, t, a) {
    for (a = a.child; a !== null; )
      vr(l, t, a), a = a.sibling;
  }
  function vr(l, t, a) {
    if (rt && typeof rt.onCommitFiberUnmount == "function")
      try {
        rt.onCommitFiberUnmount(we, a);
      } catch {
      }
    switch (a.tag) {
      case 26:
        Rl || Bt(a, t), It(
          l,
          t,
          a
        ), a.memoizedState ? a.memoizedState.count-- : a.stateNode && (a = a.stateNode, a.parentNode.removeChild(a));
        break;
      case 27:
        Rl || Bt(a, t);
        var e = xl, n = ut;
        Aa(a.type) && (xl = a.stateNode, ut = !1), It(
          l,
          t,
          a
        ), Rn(a.stateNode), xl = e, ut = n;
        break;
      case 5:
        Rl || Bt(a, t);
      case 6:
        if (e = xl, n = ut, xl = null, It(
          l,
          t,
          a
        ), xl = e, ut = n, xl !== null)
          if (ut)
            try {
              (xl.nodeType === 9 ? xl.body : xl.nodeName === "HTML" ? xl.ownerDocument.body : xl).removeChild(a.stateNode);
            } catch (u) {
              sl(
                a,
                t,
                u
              );
            }
          else
            try {
              xl.removeChild(a.stateNode);
            } catch (u) {
              sl(
                a,
                t,
                u
              );
            }
        break;
      case 18:
        xl !== null && (ut ? (l = xl, cd(
          l.nodeType === 9 ? l.body : l.nodeName === "HTML" ? l.ownerDocument.body : l,
          a.stateNode
        ), Be(l)) : cd(xl, a.stateNode));
        break;
      case 4:
        e = xl, n = ut, xl = a.stateNode.containerInfo, ut = !0, It(
          l,
          t,
          a
        ), xl = e, ut = n;
        break;
      case 0:
      case 11:
      case 14:
      case 15:
        ya(2, a, t), Rl || ya(4, a, t), It(
          l,
          t,
          a
        );
        break;
      case 1:
        Rl || (Bt(a, t), e = a.stateNode, typeof e.componentWillUnmount == "function" && fr(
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
        Rl = (e = Rl) || a.memoizedState !== null, It(
          l,
          t,
          a
        ), Rl = e;
        break;
      default:
        It(
          l,
          t,
          a
        );
    }
  }
  function yr(l, t) {
    if (t.memoizedState === null && (l = t.alternate, l !== null && (l = l.memoizedState, l !== null))) {
      l = l.dehydrated;
      try {
        Be(l);
      } catch (a) {
        sl(t, t.return, a);
      }
    }
  }
  function pr(l, t) {
    if (t.memoizedState === null && (l = t.alternate, l !== null && (l = l.memoizedState, l !== null && (l = l.dehydrated, l !== null))))
      try {
        Be(l);
      } catch (a) {
        sl(t, t.return, a);
      }
  }
  function _h(l) {
    switch (l.tag) {
      case 31:
      case 13:
      case 19:
        var t = l.stateNode;
        return t === null && (t = l.stateNode = new dr()), t;
      case 22:
        return l = l.stateNode, t = l._retryCache, t === null && (t = l._retryCache = new dr()), t;
      default:
        throw Error(o(435, l.tag));
    }
  }
  function Hu(l, t) {
    var a = _h(l);
    t.forEach(function(e) {
      if (!a.has(e)) {
        a.add(e);
        var n = Lh.bind(null, l, e);
        e.then(n, n);
      }
    });
  }
  function it(l, t) {
    var a = t.deletions;
    if (a !== null)
      for (var e = 0; e < a.length; e++) {
        var n = a[e], u = l, i = t, c = i;
        l: for (; c !== null; ) {
          switch (c.tag) {
            case 27:
              if (Aa(c.type)) {
                xl = c.stateNode, ut = !1;
                break l;
              }
              break;
            case 5:
              xl = c.stateNode, ut = !1;
              break l;
            case 3:
            case 4:
              xl = c.stateNode.containerInfo, ut = !0;
              break l;
          }
          c = c.return;
        }
        if (xl === null) throw Error(o(160));
        vr(u, i, n), xl = null, ut = !1, u = n.alternate, u !== null && (u.return = null), n.return = null;
      }
    if (t.subtreeFlags & 13886)
      for (t = t.child; t !== null; )
        gr(t, l), t = t.sibling;
  }
  var Ct = null;
  function gr(l, t) {
    var a = l.alternate, e = l.flags;
    switch (l.tag) {
      case 0:
      case 11:
      case 14:
      case 15:
        it(t, l), ct(l), e & 4 && (ya(3, l, l.return), xn(3, l), ya(5, l, l.return));
        break;
      case 1:
        it(t, l), ct(l), e & 512 && (Rl || a === null || Bt(a, a.return)), e & 64 && Ft && (l = l.updateQueue, l !== null && (e = l.callbacks, e !== null && (a = l.shared.hiddenCallbacks, l.shared.hiddenCallbacks = a === null ? e : a.concat(e))));
        break;
      case 26:
        var n = Ct;
        if (it(t, l), ct(l), e & 512 && (Rl || a === null || Bt(a, a.return)), e & 4) {
          var u = a !== null ? a.memoizedState : null;
          if (e = l.memoizedState, a === null)
            if (e === null)
              if (l.stateNode === null) {
                l: {
                  e = l.type, a = l.memoizedProps, n = n.ownerDocument || n;
                  t: switch (e) {
                    case "title":
                      u = n.getElementsByTagName("title")[0], (!u || u[We] || u[Vl] || u.namespaceURI === "http://www.w3.org/2000/svg" || u.hasAttribute("itemprop")) && (u = n.createElement(e), n.head.insertBefore(
                        u,
                        n.querySelector("head > title")
                      )), kl(u, e, a), u[Vl] = l, ql(u), e = u;
                      break l;
                    case "link":
                      var i = gd(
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
                      if (i = gd(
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
                bd(
                  n,
                  l.type,
                  l.stateNode
                );
            else
              l.stateNode = pd(
                n,
                e,
                l.memoizedProps
              );
          else
            u !== e ? (u === null ? a.stateNode !== null && (a = a.stateNode, a.parentNode.removeChild(a)) : u.count--, e === null ? bd(
              n,
              l.type,
              l.stateNode
            ) : pd(
              n,
              e,
              l.memoizedProps
            )) : e === null && l.stateNode !== null && Yc(
              l,
              l.memoizedProps,
              a.memoizedProps
            );
        }
        break;
      case 27:
        it(t, l), ct(l), e & 512 && (Rl || a === null || Bt(a, a.return)), a !== null && e & 4 && Yc(
          l,
          l.memoizedProps,
          a.memoizedProps
        );
        break;
      case 5:
        if (it(t, l), ct(l), e & 512 && (Rl || a === null || Bt(a, a.return)), l.flags & 32) {
          n = l.stateNode;
          try {
            ie(n, "");
          } catch (D) {
            sl(l, l.return, D);
          }
        }
        e & 4 && l.stateNode != null && (n = l.memoizedProps, Yc(
          l,
          n,
          a !== null ? a.memoizedProps : n
        )), e & 1024 && (Xc = !0);
        break;
      case 6:
        if (it(t, l), ct(l), e & 4) {
          if (l.stateNode === null)
            throw Error(o(162));
          e = l.memoizedProps, a = l.stateNode;
          try {
            a.nodeValue = e;
          } catch (D) {
            sl(l, l.return, D);
          }
        }
        break;
      case 3:
        if (Fu = null, n = Ct, Ct = Wu(t.containerInfo), it(t, l), Ct = n, ct(l), e & 4 && a !== null && a.memoizedState.isDehydrated)
          try {
            Be(t.containerInfo);
          } catch (D) {
            sl(l, l.return, D);
          }
        Xc && (Xc = !1, br(l));
        break;
      case 4:
        e = Ct, Ct = Wu(
          l.stateNode.containerInfo
        ), it(t, l), ct(l), Ct = e;
        break;
      case 12:
        it(t, l), ct(l);
        break;
      case 31:
        it(t, l), ct(l), e & 4 && (e = l.updateQueue, e !== null && (l.updateQueue = null, Hu(l, e)));
        break;
      case 13:
        it(t, l), ct(l), l.child.flags & 8192 && l.memoizedState !== null != (a !== null && a.memoizedState !== null) && (Bu = H()), e & 4 && (e = l.updateQueue, e !== null && (l.updateQueue = null, Hu(l, e)));
        break;
      case 22:
        n = l.memoizedState !== null;
        var s = a !== null && a.memoizedState !== null, y = Ft, x = Rl;
        if (Ft = y || n, Rl = x || s, it(t, l), Rl = x, Ft = y, ct(l), e & 8192)
          l: for (t = l.stateNode, t._visibility = n ? t._visibility & -2 : t._visibility | 1, n && (a === null || s || Ft || Rl || Ja(l)), a = null, t = l; ; ) {
            if (t.tag === 5 || t.tag === 26) {
              if (a === null) {
                s = a = t;
                try {
                  if (u = s.stateNode, n)
                    i = u.style, typeof i.setProperty == "function" ? i.setProperty("display", "none", "important") : i.display = "none";
                  else {
                    c = s.stateNode;
                    var z = s.memoizedProps.style, g = z != null && z.hasOwnProperty("display") ? z.display : null;
                    c.style.display = g == null || typeof g == "boolean" ? "" : ("" + g).trim();
                  }
                } catch (D) {
                  sl(s, s.return, D);
                }
              }
            } else if (t.tag === 6) {
              if (a === null) {
                s = t;
                try {
                  s.stateNode.nodeValue = n ? "" : s.memoizedProps;
                } catch (D) {
                  sl(s, s.return, D);
                }
              }
            } else if (t.tag === 18) {
              if (a === null) {
                s = t;
                try {
                  var b = s.stateNode;
                  n ? fd(b, !0) : fd(s.stateNode, !1);
                } catch (D) {
                  sl(s, s.return, D);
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
        it(t, l), ct(l), e & 4 && (e = l.updateQueue, e !== null && (l.updateQueue = null, Hu(l, e)));
        break;
      case 30:
        break;
      case 21:
        break;
      default:
        it(t, l), ct(l);
    }
  }
  function ct(l) {
    var t = l.flags;
    if (t & 2) {
      try {
        for (var a, e = l.return; e !== null; ) {
          if (or(e)) {
            a = e;
            break;
          }
          e = e.return;
        }
        if (a == null) throw Error(o(160));
        switch (a.tag) {
          case 27:
            var n = a.stateNode, u = qc(l);
            ju(l, u, n);
            break;
          case 5:
            var i = a.stateNode;
            a.flags & 32 && (ie(i, ""), a.flags &= -33);
            var c = qc(l);
            ju(l, c, i);
            break;
          case 3:
          case 4:
            var s = a.stateNode.containerInfo, y = qc(l);
            Gc(
              l,
              y,
              s
            );
            break;
          default:
            throw Error(o(161));
        }
      } catch (x) {
        sl(l, l.return, x);
      }
      l.flags &= -3;
    }
    t & 4096 && (l.flags &= -4097);
  }
  function br(l) {
    if (l.subtreeFlags & 1024)
      for (l = l.child; l !== null; ) {
        var t = l;
        br(t), t.tag === 5 && t.flags & 1024 && t.stateNode.reset(), l = l.sibling;
      }
  }
  function Pt(l, t) {
    if (t.subtreeFlags & 8772)
      for (t = t.child; t !== null; )
        hr(l, t.alternate, t), t = t.sibling;
  }
  function Ja(l) {
    for (l = l.child; l !== null; ) {
      var t = l;
      switch (t.tag) {
        case 0:
        case 11:
        case 14:
        case 15:
          ya(4, t, t.return), Ja(t);
          break;
        case 1:
          Bt(t, t.return);
          var a = t.stateNode;
          typeof a.componentWillUnmount == "function" && fr(
            t,
            t.return,
            a
          ), Ja(t);
          break;
        case 27:
          Rn(t.stateNode);
        case 26:
        case 5:
          Bt(t, t.return), Ja(t);
          break;
        case 22:
          t.memoizedState === null && Ja(t);
          break;
        case 30:
          Ja(t);
          break;
        default:
          Ja(t);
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
          ), xn(4, u);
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
              sl(e, e.return, y);
            }
          if (e = u, n = e.updateQueue, n !== null) {
            var c = e.stateNode;
            try {
              var s = n.shared.hiddenCallbacks;
              if (s !== null)
                for (n.shared.hiddenCallbacks = null, n = 0; n < s.length; n++)
                  Ws(s[n], c);
            } catch (y) {
              sl(e, e.return, y);
            }
          }
          a && i & 64 && cr(u), An(u, u.return);
          break;
        case 27:
          rr(u);
        case 26:
        case 5:
          la(
            n,
            u,
            a
          ), a && e === null && i & 4 && sr(u), An(u, u.return);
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
          ), a && i & 4 && yr(n, u);
          break;
        case 13:
          la(
            n,
            u,
            a
          ), a && i & 4 && pr(n, u);
          break;
        case 22:
          u.memoizedState === null && la(
            n,
            u,
            a
          ), An(u, u.return);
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
  function Qc(l, t) {
    var a = null;
    l !== null && l.memoizedState !== null && l.memoizedState.cachePool !== null && (a = l.memoizedState.cachePool.pool), l = null, t.memoizedState !== null && t.memoizedState.cachePool !== null && (l = t.memoizedState.cachePool.pool), l !== a && (l != null && l.refCount++, a != null && sn(a));
  }
  function Zc(l, t) {
    l = null, t.alternate !== null && (l = t.alternate.memoizedState.cache), t = t.memoizedState.cache, t !== l && (t.refCount++, l != null && sn(l));
  }
  function jt(l, t, a, e) {
    if (t.subtreeFlags & 10256)
      for (t = t.child; t !== null; )
        Sr(
          l,
          t,
          a,
          e
        ), t = t.sibling;
  }
  function Sr(l, t, a, e) {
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
        ), n & 2048 && xn(9, t);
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
        ), n & 2048 && (l = null, t.alternate !== null && (l = t.alternate.memoizedState.cache), t = t.memoizedState.cache, t !== l && (t.refCount++, l != null && sn(l)));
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
            sl(t, t.return, s);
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
        ) : Tn(l, t) : u._visibility & 2 ? jt(
          l,
          t,
          a,
          e
        ) : (u._visibility |= 2, Ne(
          l,
          t,
          a,
          e,
          (t.subtreeFlags & 10256) !== 0 || !1
        )), n & 2048 && Qc(i, t);
        break;
      case 24:
        jt(
          l,
          t,
          a,
          e
        ), n & 2048 && Zc(t.alternate, t);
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
  function Ne(l, t, a, e, n) {
    for (n = n && ((t.subtreeFlags & 10256) !== 0 || !1), t = t.child; t !== null; ) {
      var u = l, i = t, c = a, s = e, y = i.flags;
      switch (i.tag) {
        case 0:
        case 11:
        case 15:
          Ne(
            u,
            i,
            c,
            s,
            n
          ), xn(8, i);
          break;
        case 23:
          break;
        case 22:
          var x = i.stateNode;
          i.memoizedState !== null ? x._visibility & 2 ? Ne(
            u,
            i,
            c,
            s,
            n
          ) : Tn(
            u,
            i
          ) : (x._visibility |= 2, Ne(
            u,
            i,
            c,
            s,
            n
          )), n && y & 2048 && Qc(
            i.alternate,
            i
          );
          break;
        case 24:
          Ne(
            u,
            i,
            c,
            s,
            n
          ), n && y & 2048 && Zc(i.alternate, i);
          break;
        default:
          Ne(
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
  function Tn(l, t) {
    if (t.subtreeFlags & 10256)
      for (t = t.child; t !== null; ) {
        var a = l, e = t, n = e.flags;
        switch (e.tag) {
          case 22:
            Tn(a, e), n & 2048 && Qc(
              e.alternate,
              e
            );
            break;
          case 24:
            Tn(a, e), n & 2048 && Zc(e.alternate, e);
            break;
          default:
            Tn(a, e);
        }
        t = t.sibling;
      }
  }
  var zn = 8192;
  function _e(l, t, a) {
    if (l.subtreeFlags & zn)
      for (l = l.child; l !== null; )
        Er(
          l,
          t,
          a
        ), l = l.sibling;
  }
  function Er(l, t, a) {
    switch (l.tag) {
      case 26:
        _e(
          l,
          t,
          a
        ), l.flags & zn && l.memoizedState !== null && hm(
          a,
          Ct,
          l.memoizedState,
          l.memoizedProps
        );
        break;
      case 5:
        _e(
          l,
          t,
          a
        );
        break;
      case 3:
      case 4:
        var e = Ct;
        Ct = Wu(l.stateNode.containerInfo), _e(
          l,
          t,
          a
        ), Ct = e;
        break;
      case 22:
        l.memoizedState === null && (e = l.alternate, e !== null && e.memoizedState !== null ? (e = zn, zn = 16777216, _e(
          l,
          t,
          a
        ), zn = e) : _e(
          l,
          t,
          a
        ));
        break;
      default:
        _e(
          l,
          t,
          a
        );
    }
  }
  function xr(l) {
    var t = l.alternate;
    if (t !== null && (l = t.child, l !== null)) {
      t.child = null;
      do
        t = l.sibling, l.sibling = null, l = t;
      while (l !== null);
    }
  }
  function Nn(l) {
    var t = l.deletions;
    if ((l.flags & 16) !== 0) {
      if (t !== null)
        for (var a = 0; a < t.length; a++) {
          var e = t[a];
          Gl = e, Tr(
            e,
            l
          );
        }
      xr(l);
    }
    if (l.subtreeFlags & 10256)
      for (l = l.child; l !== null; )
        Ar(l), l = l.sibling;
  }
  function Ar(l) {
    switch (l.tag) {
      case 0:
      case 11:
      case 15:
        Nn(l), l.flags & 2048 && ya(9, l, l.return);
        break;
      case 3:
        Nn(l);
        break;
      case 12:
        Nn(l);
        break;
      case 22:
        var t = l.stateNode;
        l.memoizedState !== null && t._visibility & 2 && (l.return === null || l.return.tag !== 13) ? (t._visibility &= -3, Lu(l)) : Nn(l);
        break;
      default:
        Nn(l);
    }
  }
  function Lu(l) {
    var t = l.deletions;
    if ((l.flags & 16) !== 0) {
      if (t !== null)
        for (var a = 0; a < t.length; a++) {
          var e = t[a];
          Gl = e, Tr(
            e,
            l
          );
        }
      xr(l);
    }
    for (l = l.child; l !== null; ) {
      switch (t = l, t.tag) {
        case 0:
        case 11:
        case 15:
          ya(8, t, t.return), Lu(t);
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
  function Tr(l, t) {
    for (; Gl !== null; ) {
      var a = Gl;
      switch (a.tag) {
        case 0:
        case 11:
        case 15:
          ya(8, a, t);
          break;
        case 23:
        case 22:
          if (a.memoizedState !== null && a.memoizedState.cachePool !== null) {
            var e = a.memoizedState.cachePool.pool;
            e != null && e.refCount++;
          }
          break;
        case 24:
          sn(a.memoizedState.cache);
      }
      if (e = a.child, e !== null) e.return = a, Gl = e;
      else
        l: for (a = l; Gl !== null; ) {
          e = Gl;
          var n = e.sibling, u = e.return;
          if (mr(e), e === a) {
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
  var Oh = {
    getCacheForType: function(l) {
      var t = wl(Ul), a = t.data.get(l);
      return a === void 0 && (a = l(), t.data.set(l, a)), a;
    },
    cacheSignal: function() {
      return wl(Ul).controller.signal;
    }
  }, Uh = typeof WeakMap == "function" ? WeakMap : Map, il = 0, pl = null, $ = null, I = 0, fl = 0, pt = null, pa = !1, Oe = !1, Vc = !1, ta = 0, zl = 0, ga = 0, ka = 0, Kc = 0, gt = 0, Ue = 0, _n = null, ft = null, wc = !1, Bu = 0, zr = 0, Yu = 1 / 0, qu = null, ba = null, Ll = 0, Sa = null, De = null, aa = 0, Jc = 0, kc = null, Nr = null, On = 0, Wc = null;
  function bt() {
    return (il & 2) !== 0 && I !== 0 ? I & -I : E.T !== null ? tf() : Xf();
  }
  function _r() {
    if (gt === 0)
      if ((I & 536870912) === 0 || ll) {
        var l = Jn;
        Jn <<= 1, (Jn & 3932160) === 0 && (Jn = 262144), gt = l;
      } else gt = 536870912;
    return l = vt.current, l !== null && (l.flags |= 32), gt;
  }
  function st(l, t, a) {
    (l === pl && (fl === 2 || fl === 9) || l.cancelPendingCommit !== null) && (Me(l, 0), Ea(
      l,
      I,
      gt,
      !1
    )), ke(l, a), ((il & 2) === 0 || l !== pl) && (l === pl && ((il & 2) === 0 && (ka |= a), zl === 4 && Ea(
      l,
      I,
      gt,
      !1
    )), Yt(l));
  }
  function Or(l, t, a) {
    if ((il & 6) !== 0) throw Error(o(327));
    var e = !a && (t & 127) === 0 && (t & l.expiredLanes) === 0 || Je(l, t), n = e ? Rh(l, t) : Fc(l, t, !0), u = e;
    do {
      if (n === 0) {
        Oe && !e && Ea(l, t, 0, !1);
        break;
      } else {
        if (a = l.current.alternate, u && !Dh(a)) {
          n = Fc(l, t, !1), u = !1;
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
              n = _n;
              var s = c.current.memoizedState.isDehydrated;
              if (s && (Me(c, i).flags |= 256), i = Fc(
                c,
                i,
                !1
              ), i !== 2) {
                if (Vc && !s) {
                  c.errorRecoveryDisabledLanes |= u, ka |= u, n = 4;
                  break l;
                }
                u = ft, ft = n, u !== null && (ft === null ? ft = u : ft.push.apply(
                  ft,
                  u
                ));
              }
              n = i;
            }
            if (u = !1, n !== 2) continue;
          }
        }
        if (n === 1) {
          Me(l, 0), Ea(l, t, 0, !0);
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
              Ea(
                e,
                t,
                gt,
                !pa
              );
              break l;
            case 2:
              ft = null;
              break;
            case 3:
            case 5:
              break;
            default:
              throw Error(o(329));
          }
          if ((t & 62914560) === t && (n = Bu + 300 - H(), 10 < n)) {
            if (Ea(
              e,
              t,
              gt,
              !pa
            ), Wn(e, 0, !0) !== 0) break l;
            aa = t, e.timeoutHandle = ud(
              Ur.bind(
                null,
                e,
                a,
                ft,
                qu,
                wc,
                t,
                gt,
                ka,
                Ue,
                pa,
                u,
                "Throttled",
                -0,
                0
              ),
              n
            );
            break l;
          }
          Ur(
            e,
            a,
            ft,
            qu,
            wc,
            t,
            gt,
            ka,
            Ue,
            pa,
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
  function Ur(l, t, a, e, n, u, i, c, s, y, x, z, g, b) {
    if (l.timeoutHandle = -1, z = t.subtreeFlags, z & 8192 || (z & 16785408) === 16785408) {
      z = {
        stylesheets: null,
        count: 0,
        imgCount: 0,
        imgBytes: 0,
        suspenseyImages: [],
        waitingForImages: !0,
        waitingForViewTransition: !1,
        unsuspend: Xt
      }, Er(
        t,
        u,
        z
      );
      var D = (u & 62914560) === u ? Bu - H() : (u & 4194048) === u ? zr - H() : 0;
      if (D = mm(
        z,
        D
      ), D !== null) {
        aa = u, l.cancelPendingCommit = D(
          Br.bind(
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
            z,
            null,
            g,
            b
          )
        ), Ea(l, u, i, !y);
        return;
      }
    }
    Br(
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
  function Dh(l) {
    for (var t = l; ; ) {
      var a = t.tag;
      if ((a === 0 || a === 11 || a === 15) && t.flags & 16384 && (a = t.updateQueue, a !== null && (a = a.stores, a !== null)))
        for (var e = 0; e < a.length; e++) {
          var n = a[e], u = n.getSnapshot;
          n = n.value;
          try {
            if (!ht(u(), n)) return !1;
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
  function Ea(l, t, a, e) {
    t &= ~Kc, t &= ~ka, l.suspendedLanes |= t, l.pingedLanes &= ~t, e && (l.warmLanes |= t), e = l.expirationTimes;
    for (var n = t; 0 < n; ) {
      var u = 31 - dt(n), i = 1 << u;
      e[u] = -1, n &= ~i;
    }
    a !== 0 && Yf(l, a, t);
  }
  function Gu() {
    return (il & 6) === 0 ? (Un(0), !1) : !0;
  }
  function $c() {
    if ($ !== null) {
      if (fl === 0)
        var l = $.return;
      else
        l = $, Kt = qa = null, dc(l), Ee = null, rn = 0, l = $;
      for (; l !== null; )
        ir(l.alternate, l), l = l.return;
      $ = null;
    }
  }
  function Me(l, t) {
    var a = l.timeoutHandle;
    a !== -1 && (l.timeoutHandle = -1, $h(a)), a = l.cancelPendingCommit, a !== null && (l.cancelPendingCommit = null, a()), aa = 0, $c(), pl = l, $ = a = Zt(l.current, null), I = t, fl = 0, pt = null, pa = !1, Oe = Je(l, t), Vc = !1, Ue = gt = Kc = ka = ga = zl = 0, ft = _n = null, wc = !1, (t & 8) !== 0 && (t |= t & 32);
    var e = l.entangledLanes;
    if (e !== 0)
      for (l = l.entanglements, e &= t; 0 < e; ) {
        var n = 31 - dt(e), u = 1 << n;
        t |= l[n], e &= ~u;
      }
    return ta = t, cu(), a;
  }
  function Dr(l, t) {
    w = null, E.H = bn, t === Se || t === vu ? (t = Ks(), fl = 3) : t === lc ? (t = Ks(), fl = 4) : fl = t === Oc ? 8 : t !== null && typeof t == "object" && typeof t.then == "function" ? 6 : 1, pt = t, $ === null && (zl = 1, Uu(
      l,
      Tt(t, l.current)
    ));
  }
  function Mr() {
    var l = vt.current;
    return l === null ? !0 : (I & 4194048) === I ? Ot === null : (I & 62914560) === I || (I & 536870912) !== 0 ? l === Ot : !1;
  }
  function Rr() {
    var l = E.H;
    return E.H = bn, l === null ? bn : l;
  }
  function Cr() {
    var l = E.A;
    return E.A = Oh, l;
  }
  function Xu() {
    zl = 4, pa || (I & 4194048) !== I && vt.current !== null || (Oe = !0), (ga & 134217727) === 0 && (ka & 134217727) === 0 || pl === null || Ea(
      pl,
      I,
      gt,
      !1
    );
  }
  function Fc(l, t, a) {
    var e = il;
    il |= 2;
    var n = Rr(), u = Cr();
    (pl !== l || I !== t) && (qu = null, Me(l, t)), t = !1;
    var i = zl;
    l: do
      try {
        if (fl !== 0 && $ !== null) {
          var c = $, s = pt;
          switch (fl) {
            case 8:
              $c(), i = 6;
              break l;
            case 3:
            case 2:
            case 9:
            case 6:
              vt.current === null && (t = !0);
              var y = fl;
              if (fl = 0, pt = null, Re(l, c, s, y), a && Oe) {
                i = 0;
                break l;
              }
              break;
            default:
              y = fl, fl = 0, pt = null, Re(l, c, s, y);
          }
        }
        Mh(), i = zl;
        break;
      } catch (x) {
        Dr(l, x);
      }
    while (!0);
    return t && l.shellSuspendCounter++, Kt = qa = null, il = e, E.H = n, E.A = u, $ === null && (pl = null, I = 0, cu()), i;
  }
  function Mh() {
    for (; $ !== null; ) jr($);
  }
  function Rh(l, t) {
    var a = il;
    il |= 2;
    var e = Rr(), n = Cr();
    pl !== l || I !== t ? (qu = null, Yu = H() + 500, Me(l, t)) : Oe = Je(
      l,
      t
    );
    l: do
      try {
        if (fl !== 0 && $ !== null) {
          t = $;
          var u = pt;
          t: switch (fl) {
            case 1:
              fl = 0, pt = null, Re(l, t, u, 1);
              break;
            case 2:
            case 9:
              if (Zs(u)) {
                fl = 0, pt = null, Hr(t);
                break;
              }
              t = function() {
                fl !== 2 && fl !== 9 || pl !== l || (fl = 7), Yt(l);
              }, u.then(t, t);
              break l;
            case 3:
              fl = 7;
              break l;
            case 4:
              fl = 5;
              break l;
            case 7:
              Zs(u) ? (fl = 0, pt = null, Hr(t)) : (fl = 0, pt = null, Re(l, t, u, 7));
              break;
            case 5:
              var i = null;
              switch ($.tag) {
                case 26:
                  i = $.memoizedState;
                case 5:
                case 27:
                  var c = $;
                  if (i ? Sd(i) : c.stateNode.complete) {
                    fl = 0, pt = null;
                    var s = c.sibling;
                    if (s !== null) $ = s;
                    else {
                      var y = c.return;
                      y !== null ? ($ = y, Qu(y)) : $ = null;
                    }
                    break t;
                  }
              }
              fl = 0, pt = null, Re(l, t, u, 5);
              break;
            case 6:
              fl = 0, pt = null, Re(l, t, u, 6);
              break;
            case 8:
              $c(), zl = 6;
              break l;
            default:
              throw Error(o(462));
          }
        }
        Ch();
        break;
      } catch (x) {
        Dr(l, x);
      }
    while (!0);
    return Kt = qa = null, E.H = e, E.A = n, il = a, $ !== null ? 0 : (pl = null, I = 0, cu(), zl);
  }
  function Ch() {
    for (; $ !== null && !di(); )
      jr($);
  }
  function jr(l) {
    var t = nr(l.alternate, l, ta);
    l.memoizedProps = l.pendingProps, t === null ? Qu(l) : $ = t;
  }
  function Hr(l) {
    var t = l, a = t.alternate;
    switch (t.tag) {
      case 15:
      case 0:
        t = Io(
          a,
          t,
          t.pendingProps,
          t.type,
          void 0,
          I
        );
        break;
      case 11:
        t = Io(
          a,
          t,
          t.pendingProps,
          t.type.render,
          t.ref,
          I
        );
        break;
      case 5:
        dc(t);
      default:
        ir(a, t), t = $ = Rs(t, ta), t = nr(a, t, ta);
    }
    l.memoizedProps = l.pendingProps, t === null ? Qu(l) : $ = t;
  }
  function Re(l, t, a, e) {
    Kt = qa = null, dc(t), Ee = null, rn = 0;
    var n = t.return;
    try {
      if (Eh(
        l,
        n,
        t,
        a,
        I
      )) {
        zl = 1, Uu(
          l,
          Tt(a, l.current)
        ), $ = null;
        return;
      }
    } catch (u) {
      if (n !== null) throw $ = n, u;
      zl = 1, Uu(
        l,
        Tt(a, l.current)
      ), $ = null;
      return;
    }
    t.flags & 32768 ? (ll || e === 1 ? l = !0 : Oe || (I & 536870912) !== 0 ? l = !1 : (pa = l = !0, (e === 2 || e === 9 || e === 3 || e === 6) && (e = vt.current, e !== null && e.tag === 13 && (e.flags |= 16384))), Lr(t, l)) : Qu(t);
  }
  function Qu(l) {
    var t = l;
    do {
      if ((t.flags & 32768) !== 0) {
        Lr(
          t,
          pa
        );
        return;
      }
      l = t.return;
      var a = Th(
        t.alternate,
        t,
        ta
      );
      if (a !== null) {
        $ = a;
        return;
      }
      if (t = t.sibling, t !== null) {
        $ = t;
        return;
      }
      $ = t = l;
    } while (t !== null);
    zl === 0 && (zl = 5);
  }
  function Lr(l, t) {
    do {
      var a = zh(l.alternate, l);
      if (a !== null) {
        a.flags &= 32767, $ = a;
        return;
      }
      if (a = l.return, a !== null && (a.flags |= 32768, a.subtreeFlags = 0, a.deletions = null), !t && (l = l.sibling, l !== null)) {
        $ = l;
        return;
      }
      $ = l = a;
    } while (l !== null);
    zl = 6, $ = null;
  }
  function Br(l, t, a, e, n, u, i, c, s) {
    l.cancelPendingCommit = null;
    do
      Zu();
    while (Ll !== 0);
    if ((il & 6) !== 0) throw Error(o(327));
    if (t !== null) {
      if (t === l.current) throw Error(o(177));
      if (u = t.lanes | t.childLanes, u |= qi, d0(
        l,
        a,
        u,
        i,
        c,
        s
      ), l === pl && ($ = pl = null, I = 0), De = t, Sa = l, aa = a, Jc = u, kc = n, Nr = e, (t.subtreeFlags & 10256) !== 0 || (t.flags & 10256) !== 0 ? (l.callbackNode = null, l.callbackPriority = 0, Bh(Pa, function() {
        return Qr(), null;
      })) : (l.callbackNode = null, l.callbackPriority = 0), e = (t.flags & 13878) !== 0, (t.subtreeFlags & 13878) !== 0 || e) {
        e = E.T, E.T = null, n = _.p, _.p = 2, i = il, il |= 4;
        try {
          Nh(l, t, a);
        } finally {
          il = i, _.p = n, E.T = e;
        }
      }
      Ll = 1, Yr(), qr(), Gr();
    }
  }
  function Yr() {
    if (Ll === 1) {
      Ll = 0;
      var l = Sa, t = De, a = (t.flags & 13878) !== 0;
      if ((t.subtreeFlags & 13878) !== 0 || a) {
        a = E.T, E.T = null;
        var e = _.p;
        _.p = 2;
        var n = il;
        il |= 4;
        try {
          gr(t, l);
          var u = of, i = As(l.containerInfo), c = u.focusedElem, s = u.selectionRange;
          if (i !== c && c && c.ownerDocument && xs(
            c.ownerDocument.documentElement,
            c
          )) {
            if (s !== null && ji(c)) {
              var y = s.start, x = s.end;
              if (x === void 0 && (x = y), "selectionStart" in c)
                c.selectionStart = y, c.selectionEnd = Math.min(
                  x,
                  c.value.length
                );
              else {
                var z = c.ownerDocument || document, g = z && z.defaultView || window;
                if (g.getSelection) {
                  var b = g.getSelection(), D = c.textContent.length, G = Math.min(s.start, D), yl = s.end === void 0 ? G : Math.min(s.end, D);
                  !b.extend && G > yl && (i = yl, yl = G, G = i);
                  var m = Es(
                    c,
                    G
                  ), r = Es(
                    c,
                    yl
                  );
                  if (m && r && (b.rangeCount !== 1 || b.anchorNode !== m.node || b.anchorOffset !== m.offset || b.focusNode !== r.node || b.focusOffset !== r.offset)) {
                    var v = z.createRange();
                    v.setStart(m.node, m.offset), b.removeAllRanges(), G > yl ? (b.addRange(v), b.extend(r.node, r.offset)) : (v.setEnd(r.node, r.offset), b.addRange(v));
                  }
                }
              }
            }
            for (z = [], b = c; b = b.parentNode; )
              b.nodeType === 1 && z.push({
                element: b,
                left: b.scrollLeft,
                top: b.scrollTop
              });
            for (typeof c.focus == "function" && c.focus(), c = 0; c < z.length; c++) {
              var A = z[c];
              A.element.scrollLeft = A.left, A.element.scrollTop = A.top;
            }
          }
          ti = !!sf, of = sf = null;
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
      var l = Sa, t = De, a = (t.flags & 8772) !== 0;
      if ((t.subtreeFlags & 8772) !== 0 || a) {
        a = E.T, E.T = null;
        var e = _.p;
        _.p = 2;
        var n = il;
        il |= 4;
        try {
          hr(l, t.alternate, t);
        } finally {
          il = n, _.p = e, E.T = a;
        }
      }
      Ll = 3;
    }
  }
  function Gr() {
    if (Ll === 4 || Ll === 3) {
      Ll = 0, Ze();
      var l = Sa, t = De, a = aa, e = Nr;
      (t.subtreeFlags & 10256) !== 0 || (t.flags & 10256) !== 0 ? Ll = 5 : (Ll = 0, De = Sa = null, Xr(l, l.pendingLanes));
      var n = l.pendingLanes;
      if (n === 0 && (ba = null), vi(a), t = t.stateNode, rt && typeof rt.onCommitFiberRoot == "function")
        try {
          rt.onCommitFiberRoot(
            we,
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
      (aa & 3) !== 0 && Zu(), Yt(l), n = l.pendingLanes, (a & 261930) !== 0 && (n & 42) !== 0 ? l === Wc ? On++ : (On = 0, Wc = l) : On = 0, Un(0);
    }
  }
  function Xr(l, t) {
    (l.pooledCacheLanes &= t) === 0 && (t = l.pooledCache, t != null && (l.pooledCache = null, sn(t)));
  }
  function Zu() {
    return Yr(), qr(), Gr(), Qr();
  }
  function Qr() {
    if (Ll !== 5) return !1;
    var l = Sa, t = Jc;
    Jc = 0;
    var a = vi(aa), e = E.T, n = _.p;
    try {
      _.p = 32 > a ? 32 : a, E.T = null, a = kc, kc = null;
      var u = Sa, i = aa;
      if (Ll = 0, De = Sa = null, aa = 0, (il & 6) !== 0) throw Error(o(331));
      var c = il;
      if (il |= 4, Ar(u.current), Sr(
        u,
        u.current,
        i,
        a
      ), il = c, Un(0, !1), rt && typeof rt.onPostCommitFiberRoot == "function")
        try {
          rt.onPostCommitFiberRoot(we, u);
        } catch {
        }
      return !0;
    } finally {
      _.p = n, E.T = e, Xr(l, t);
    }
  }
  function Zr(l, t, a) {
    t = Tt(a, t), t = _c(l.stateNode, t, 2), l = ha(l, t, 2), l !== null && (ke(l, 2), Yt(l));
  }
  function sl(l, t, a) {
    if (l.tag === 3)
      Zr(l, l, a);
    else
      for (; t !== null; ) {
        if (t.tag === 3) {
          Zr(
            t,
            l,
            a
          );
          break;
        } else if (t.tag === 1) {
          var e = t.stateNode;
          if (typeof t.type.getDerivedStateFromError == "function" || typeof e.componentDidCatch == "function" && (ba === null || !ba.has(e))) {
            l = Tt(a, l), a = Vo(2), e = ha(t, a, 2), e !== null && (Ko(
              a,
              e,
              t,
              l
            ), ke(e, 2), Yt(e));
            break;
          }
        }
        t = t.return;
      }
  }
  function Ic(l, t, a) {
    var e = l.pingCache;
    if (e === null) {
      e = l.pingCache = new Uh();
      var n = /* @__PURE__ */ new Set();
      e.set(t, n);
    } else
      n = e.get(t), n === void 0 && (n = /* @__PURE__ */ new Set(), e.set(t, n));
    n.has(a) || (Vc = !0, n.add(a), l = jh.bind(null, l, t, a), t.then(l, l));
  }
  function jh(l, t, a) {
    var e = l.pingCache;
    e !== null && e.delete(t), l.pingedLanes |= l.suspendedLanes & a, l.warmLanes &= ~a, pl === l && (I & a) === a && (zl === 4 || zl === 3 && (I & 62914560) === I && 300 > H() - Bu ? (il & 2) === 0 && Me(l, 0) : Kc |= a, Ue === I && (Ue = 0)), Yt(l);
  }
  function Vr(l, t) {
    t === 0 && (t = Bf()), l = La(l, t), l !== null && (ke(l, t), Yt(l));
  }
  function Hh(l) {
    var t = l.memoizedState, a = 0;
    t !== null && (a = t.retryLane), Vr(l, a);
  }
  function Lh(l, t) {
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
    e !== null && e.delete(t), Vr(l, a);
  }
  function Bh(l, t) {
    return Qe(l, t);
  }
  var Vu = null, Ce = null, Pc = !1, Ku = !1, lf = !1, xa = 0;
  function Yt(l) {
    l !== Ce && l.next === null && (Ce === null ? Vu = Ce = l : Ce = Ce.next = l), Ku = !0, Pc || (Pc = !0, qh());
  }
  function Un(l, t) {
    if (!lf && Ku) {
      lf = !0;
      do
        for (var a = !1, e = Vu; e !== null; ) {
          if (l !== 0) {
            var n = e.pendingLanes;
            if (n === 0) var u = 0;
            else {
              var i = e.suspendedLanes, c = e.pingedLanes;
              u = (1 << 31 - dt(42 | l) + 1) - 1, u &= n & ~(i & ~c), u = u & 201326741 ? u & 201326741 | 1 : u ? u | 2 : 0;
            }
            u !== 0 && (a = !0, kr(e, u));
          } else
            u = I, u = Wn(
              e,
              e === pl ? u : 0,
              e.cancelPendingCommit !== null || e.timeoutHandle !== -1
            ), (u & 3) === 0 || Je(e, u) || (a = !0, kr(e, u));
          e = e.next;
        }
      while (a);
      lf = !1;
    }
  }
  function Yh() {
    Kr();
  }
  function Kr() {
    Ku = Pc = !1;
    var l = 0;
    xa !== 0 && Wh() && (l = xa);
    for (var t = H(), a = null, e = Vu; e !== null; ) {
      var n = e.next, u = wr(e, t);
      u === 0 ? (e.next = null, a === null ? Vu = n : a.next = n, n === null && (Ce = a)) : (a = e, (l !== 0 || (u & 3) !== 0) && (Ku = !0)), e = n;
    }
    Ll !== 0 && Ll !== 5 || Un(l), xa !== 0 && (xa = 0);
  }
  function wr(l, t) {
    for (var a = l.suspendedLanes, e = l.pingedLanes, n = l.expirationTimes, u = l.pendingLanes & -62914561; 0 < u; ) {
      var i = 31 - dt(u), c = 1 << i, s = n[i];
      s === -1 ? ((c & a) === 0 || (c & e) !== 0) && (n[i] = r0(c, t)) : s <= t && (l.expiredLanes |= c), u &= ~c;
    }
    if (t = pl, a = I, a = Wn(
      l,
      l === t ? a : 0,
      l.cancelPendingCommit !== null || l.timeoutHandle !== -1
    ), e = l.callbackNode, a === 0 || l === t && (fl === 2 || fl === 9) || l.cancelPendingCommit !== null)
      return e !== null && e !== null && qt(e), l.callbackNode = null, l.callbackPriority = 0;
    if ((a & 3) === 0 || Je(l, a)) {
      if (t = a & -a, t === l.callbackPriority) return t;
      switch (e !== null && qt(e), vi(a)) {
        case 2:
        case 8:
          a = Ke;
          break;
        case 32:
          a = Pa;
          break;
        case 268435456:
          a = Lf;
          break;
        default:
          a = Pa;
      }
      return e = Jr.bind(null, l), a = Qe(a, e), l.callbackPriority = t, l.callbackNode = a, t;
    }
    return e !== null && e !== null && qt(e), l.callbackPriority = 2, l.callbackNode = null, 2;
  }
  function Jr(l, t) {
    if (Ll !== 0 && Ll !== 5)
      return l.callbackNode = null, l.callbackPriority = 0, null;
    var a = l.callbackNode;
    if (Zu() && l.callbackNode !== a)
      return null;
    var e = I;
    return e = Wn(
      l,
      l === pl ? e : 0,
      l.cancelPendingCommit !== null || l.timeoutHandle !== -1
    ), e === 0 ? null : (Or(l, e, t), wr(l, H()), l.callbackNode != null && l.callbackNode === a ? Jr.bind(null, l) : null);
  }
  function kr(l, t) {
    if (Zu()) return null;
    Or(l, t, !0);
  }
  function qh() {
    Fh(function() {
      (il & 6) !== 0 ? Qe(
        Kn,
        Yh
      ) : Kr();
    });
  }
  function tf() {
    if (xa === 0) {
      var l = ge;
      l === 0 && (l = wn, wn <<= 1, (wn & 261888) === 0 && (wn = 256)), xa = l;
    }
    return xa;
  }
  function Wr(l) {
    return l == null || typeof l == "symbol" || typeof l == "boolean" ? null : typeof l == "function" ? l : Pn("" + l);
  }
  function $r(l, t) {
    var a = t.ownerDocument.createElement("input");
    return a.name = t.name, a.value = t.value, l.id && a.setAttribute("form", l.id), t.parentNode.insertBefore(a, t), l = new FormData(l), a.parentNode.removeChild(a), l;
  }
  function Gh(l, t, a, e, n) {
    if (t === "submit" && a && a.stateNode === n) {
      var u = Wr(
        (n[et] || null).action
      ), i = e.submitter;
      i && (t = (t = i[et] || null) ? Wr(t.formAction) : i.getAttribute("formAction"), t !== null && (u = t, i = null));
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
                  var s = i ? $r(n, i) : new FormData(n);
                  Ec(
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
                typeof u == "function" && (c.preventDefault(), s = i ? $r(n, i) : new FormData(n), Ec(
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
  for (var af = 0; af < Yi.length; af++) {
    var ef = Yi[af], Xh = ef.toLowerCase(), Qh = ef[0].toUpperCase() + ef.slice(1);
    Rt(
      Xh,
      "on" + Qh
    );
  }
  Rt(Ns, "onAnimationEnd"), Rt(_s, "onAnimationIteration"), Rt(Os, "onAnimationStart"), Rt("dblclick", "onDoubleClick"), Rt("focusin", "onFocus"), Rt("focusout", "onBlur"), Rt(nh, "onTransitionRun"), Rt(uh, "onTransitionStart"), Rt(ih, "onTransitionCancel"), Rt(Us, "onTransitionEnd"), ne("onMouseEnter", ["mouseout", "mouseover"]), ne("onMouseLeave", ["mouseout", "mouseover"]), ne("onPointerEnter", ["pointerout", "pointerover"]), ne("onPointerLeave", ["pointerout", "pointerover"]), Ra(
    "onChange",
    "change click focusin focusout input keydown keyup selectionchange".split(" ")
  ), Ra(
    "onSelect",
    "focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(
      " "
    )
  ), Ra("onBeforeInput", [
    "compositionend",
    "keypress",
    "textInput",
    "paste"
  ]), Ra(
    "onCompositionEnd",
    "compositionend focusout keydown keypress keyup mousedown".split(" ")
  ), Ra(
    "onCompositionStart",
    "compositionstart focusout keydown keypress keyup mousedown".split(" ")
  ), Ra(
    "onCompositionUpdate",
    "compositionupdate focusout keydown keypress keyup mousedown".split(" ")
  );
  var Dn = "abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(
    " "
  ), Zh = new Set(
    "beforetoggle cancel close invalid load scroll scrollend toggle".split(" ").concat(Dn)
  );
  function Fr(l, t) {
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
              iu(x);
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
              iu(x);
            }
            n.currentTarget = null, u = s;
          }
      }
    }
  }
  function F(l, t) {
    var a = t[yi];
    a === void 0 && (a = t[yi] = /* @__PURE__ */ new Set());
    var e = l + "__bubble";
    a.has(e) || (Ir(t, l, 2, !1), a.add(e));
  }
  function nf(l, t, a) {
    var e = 0;
    t && (e |= 4), Ir(
      a,
      l,
      e,
      t
    );
  }
  var wu = "_reactListening" + Math.random().toString(36).slice(2);
  function uf(l) {
    if (!l[wu]) {
      l[wu] = !0, Vf.forEach(function(a) {
        a !== "selectionchange" && (Zh.has(a) || nf(a, !1, l), nf(a, !0, l));
      });
      var t = l.nodeType === 9 ? l : l.ownerDocument;
      t === null || t[wu] || (t[wu] = !0, nf("selectionchange", !1, t));
    }
  }
  function Ir(l, t, a, e) {
    switch (_d(t)) {
      case 2:
        var n = pm;
        break;
      case 8:
        n = gm;
        break;
      default:
        n = Ef;
    }
    a = n.bind(
      null,
      t,
      a,
      l
    ), n = void 0, !zi || t !== "touchstart" && t !== "touchmove" && t !== "wheel" || (n = !0), e ? n !== void 0 ? l.addEventListener(t, a, {
      capture: !0,
      passive: n
    }) : l.addEventListener(t, a, !0) : n !== void 0 ? l.addEventListener(t, a, {
      passive: n
    }) : l.addEventListener(t, a, !1);
  }
  function cf(l, t, a, e, n) {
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
            if (i = te(c), i === null) return;
            if (s = i.tag, s === 5 || s === 6 || s === 26 || s === 27) {
              e = u = i;
              continue l;
            }
            c = c.parentNode;
          }
        }
        e = e.return;
      }
    as(function() {
      var y = u, x = Ai(a), z = [];
      l: {
        var g = Ds.get(l);
        if (g !== void 0) {
          var b = eu, D = l;
          switch (l) {
            case "keypress":
              if (tu(a) === 0) break l;
            case "keydown":
            case "keyup":
              b = L0;
              break;
            case "focusin":
              D = "focus", b = Ui;
              break;
            case "focusout":
              D = "blur", b = Ui;
              break;
            case "beforeblur":
            case "afterblur":
              b = Ui;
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
              b = us;
              break;
            case "drag":
            case "dragend":
            case "dragenter":
            case "dragexit":
            case "dragleave":
            case "dragover":
            case "dragstart":
            case "drop":
              b = T0;
              break;
            case "touchcancel":
            case "touchend":
            case "touchmove":
            case "touchstart":
              b = q0;
              break;
            case Ns:
            case _s:
            case Os:
              b = _0;
              break;
            case Us:
              b = X0;
              break;
            case "scroll":
            case "scrollend":
              b = x0;
              break;
            case "wheel":
              b = Z0;
              break;
            case "copy":
            case "cut":
            case "paste":
              b = U0;
              break;
            case "gotpointercapture":
            case "lostpointercapture":
            case "pointercancel":
            case "pointerdown":
            case "pointermove":
            case "pointerout":
            case "pointerover":
            case "pointerup":
              b = cs;
              break;
            case "toggle":
            case "beforetoggle":
              b = K0;
          }
          var G = (t & 4) !== 0, yl = !G && (l === "scroll" || l === "scrollend"), m = G ? g !== null ? g + "Capture" : null : g;
          G = [];
          for (var r = y, v; r !== null; ) {
            var A = r;
            if (v = A.stateNode, A = A.tag, A !== 5 && A !== 26 && A !== 27 || v === null || m === null || (A = Fe(r, m), A != null && G.push(
              Mn(r, A, v)
            )), yl) break;
            r = r.return;
          }
          0 < G.length && (g = new b(
            g,
            D,
            null,
            a,
            x
          ), z.push({ event: g, listeners: G }));
        }
      }
      if ((t & 7) === 0) {
        l: {
          if (g = l === "mouseover" || l === "pointerover", b = l === "mouseout" || l === "pointerout", g && a !== xi && (D = a.relatedTarget || a.fromElement) && (te(D) || D[le]))
            break l;
          if ((b || g) && (g = x.window === x ? x : (g = x.ownerDocument) ? g.defaultView || g.parentWindow : window, b ? (D = a.relatedTarget || a.toElement, b = y, D = D ? te(D) : null, D !== null && (yl = Y(D), G = D.tag, D !== yl || G !== 5 && G !== 27 && G !== 6) && (D = null)) : (b = null, D = y), b !== D)) {
            if (G = us, A = "onMouseLeave", m = "onMouseEnter", r = "mouse", (l === "pointerout" || l === "pointerover") && (G = cs, A = "onPointerLeave", m = "onPointerEnter", r = "pointer"), yl = b == null ? g : $e(b), v = D == null ? g : $e(D), g = new G(
              A,
              r + "leave",
              b,
              a,
              x
            ), g.target = yl, g.relatedTarget = v, A = null, te(x) === y && (G = new G(
              m,
              r + "enter",
              D,
              a,
              x
            ), G.target = v, G.relatedTarget = yl, A = G), yl = A, b && D)
              t: {
                for (G = Vh, m = b, r = D, v = 0, A = m; A; A = G(A))
                  v++;
                A = 0;
                for (var B = r; B; B = G(B))
                  A++;
                for (; 0 < v - A; )
                  m = G(m), v--;
                for (; 0 < A - v; )
                  r = G(r), A--;
                for (; v--; ) {
                  if (m === r || r !== null && m === r.alternate) {
                    G = m;
                    break t;
                  }
                  m = G(m), r = G(r);
                }
                G = null;
              }
            else G = null;
            b !== null && Pr(
              z,
              g,
              b,
              G,
              !1
            ), D !== null && yl !== null && Pr(
              z,
              yl,
              D,
              G,
              !0
            );
          }
        }
        l: {
          if (g = y ? $e(y) : window, b = g.nodeName && g.nodeName.toLowerCase(), b === "select" || b === "input" && g.type === "file")
            var nl = vs;
          else if (hs(g))
            if (ys)
              nl = th;
            else {
              nl = P0;
              var j = I0;
            }
          else
            b = g.nodeName, !b || b.toLowerCase() !== "input" || g.type !== "checkbox" && g.type !== "radio" ? y && Ei(y.elementType) && (nl = vs) : nl = lh;
          if (nl && (nl = nl(l, y))) {
            ms(
              z,
              nl,
              a,
              x
            );
            break l;
          }
          j && j(l, g, y), l === "focusout" && y && g.type === "number" && y.memoizedProps.value != null && Si(g, "number", g.value);
        }
        switch (j = y ? $e(y) : window, l) {
          case "focusin":
            (hs(j) || j.contentEditable === "true") && (oe = j, Hi = y, un = null);
            break;
          case "focusout":
            un = Hi = oe = null;
            break;
          case "mousedown":
            Li = !0;
            break;
          case "contextmenu":
          case "mouseup":
          case "dragend":
            Li = !1, Ts(z, a, x);
            break;
          case "selectionchange":
            if (eh) break;
          case "keydown":
          case "keyup":
            Ts(z, a, x);
        }
        var J;
        if (Mi)
          l: {
            switch (l) {
              case "compositionstart":
                var P = "onCompositionStart";
                break l;
              case "compositionend":
                P = "onCompositionEnd";
                break l;
              case "compositionupdate":
                P = "onCompositionUpdate";
                break l;
            }
            P = void 0;
          }
        else
          se ? rs(l, a) && (P = "onCompositionEnd") : l === "keydown" && a.keyCode === 229 && (P = "onCompositionStart");
        P && (fs && a.locale !== "ko" && (se || P !== "onCompositionStart" ? P === "onCompositionEnd" && se && (J = es()) : (ia = x, Ni = "value" in ia ? ia.value : ia.textContent, se = !0)), j = Ju(y, P), 0 < j.length && (P = new is(
          P,
          l,
          null,
          a,
          x
        ), z.push({ event: P, listeners: j }), J ? P.data = J : (J = ds(a), J !== null && (P.data = J)))), (J = J0 ? k0(l, a) : W0(l, a)) && (P = Ju(y, "onBeforeInput"), 0 < P.length && (j = new is(
          "onBeforeInput",
          "beforeinput",
          null,
          a,
          x
        ), z.push({
          event: j,
          listeners: P
        }), j.data = J)), Gh(
          z,
          l,
          y,
          a,
          x
        );
      }
      Fr(z, t);
    });
  }
  function Mn(l, t, a) {
    return {
      instance: l,
      listener: t,
      currentTarget: a
    };
  }
  function Ju(l, t) {
    for (var a = t + "Capture", e = []; l !== null; ) {
      var n = l, u = n.stateNode;
      if (n = n.tag, n !== 5 && n !== 26 && n !== 27 || u === null || (n = Fe(l, a), n != null && e.unshift(
        Mn(l, n, u)
      ), n = Fe(l, t), n != null && e.push(
        Mn(l, n, u)
      )), l.tag === 3) return e;
      l = l.return;
    }
    return [];
  }
  function Vh(l) {
    if (l === null) return null;
    do
      l = l.return;
    while (l && l.tag !== 5 && l.tag !== 27);
    return l || null;
  }
  function Pr(l, t, a, e, n) {
    for (var u = t._reactName, i = []; a !== null && a !== e; ) {
      var c = a, s = c.alternate, y = c.stateNode;
      if (c = c.tag, s !== null && s === e) break;
      c !== 5 && c !== 26 && c !== 27 || y === null || (s = y, n ? (y = Fe(a, u), y != null && i.unshift(
        Mn(a, y, s)
      )) : n || (y = Fe(a, u), y != null && i.push(
        Mn(a, y, s)
      ))), a = a.return;
    }
    i.length !== 0 && l.push({ event: t, listeners: i });
  }
  var Kh = /\r\n?/g, wh = /\u0000|\uFFFD/g;
  function ld(l) {
    return (typeof l == "string" ? l : "" + l).replace(Kh, `
`).replace(wh, "");
  }
  function td(l, t) {
    return t = ld(t), ld(l) === t;
  }
  function vl(l, t, a, e, n, u) {
    switch (a) {
      case "children":
        typeof e == "string" ? t === "body" || t === "textarea" && e === "" || ie(l, e) : (typeof e == "number" || typeof e == "bigint") && t !== "body" && ie(l, "" + e);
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
        ls(l, e, u);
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
          typeof u == "function" && (a === "formAction" ? (t !== "input" && vl(l, t, "name", n.name, n, null), vl(
            l,
            t,
            "formEncType",
            n.formEncType,
            n,
            null
          ), vl(
            l,
            t,
            "formMethod",
            n.formMethod,
            n,
            null
          ), vl(
            l,
            t,
            "formTarget",
            n.formTarget,
            n,
            null
          )) : (vl(l, t, "encType", n.encType, n, null), vl(l, t, "method", n.method, n, null), vl(l, t, "target", n.target, n, null)));
        if (e == null || typeof e == "symbol" || typeof e == "boolean") {
          l.removeAttribute(a);
          break;
        }
        e = Pn("" + e), l.setAttribute(a, e);
        break;
      case "onClick":
        e != null && (l.onclick = Xt);
        break;
      case "onScroll":
        e != null && F("scroll", l);
        break;
      case "onScrollEnd":
        e != null && F("scrollend", l);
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
        F("beforetoggle", l), F("toggle", l), $n(l, "popover", e);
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
        $n(l, "is", e);
        break;
      case "innerText":
      case "textContent":
        break;
      default:
        (!(2 < a.length) || a[0] !== "o" && a[0] !== "O" || a[1] !== "n" && a[1] !== "N") && (a = S0.get(a) || a, $n(l, a, e));
    }
  }
  function ff(l, t, a, e, n, u) {
    switch (a) {
      case "style":
        ls(l, e, u);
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
        typeof e == "string" ? ie(l, e) : (typeof e == "number" || typeof e == "bigint") && ie(l, "" + e);
        break;
      case "onScroll":
        e != null && F("scroll", l);
        break;
      case "onScrollEnd":
        e != null && F("scrollend", l);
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
        if (!Kf.hasOwnProperty(a))
          l: {
            if (a[0] === "o" && a[1] === "n" && (n = a.endsWith("Capture"), t = a.slice(2, n ? a.length - 7 : void 0), u = l[et] || null, u = u != null ? u[a] : null, typeof u == "function" && l.removeEventListener(t, u, n), typeof e == "function")) {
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
        F("error", l), F("load", l);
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
                  vl(l, t, u, i, a, null);
              }
          }
        n && vl(l, t, "srcSet", a.srcSet, a, null), e && vl(l, t, "src", a.src, a, null);
        return;
      case "input":
        F("invalid", l);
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
                  vl(l, t, e, x, a, null);
              }
          }
        $f(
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
        F("invalid", l), e = i = u = null;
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
                vl(l, t, n, c, a, null);
            }
        t = u, a = i, l.multiple = !!e, t != null ? ue(l, !!e, t, !1) : a != null && ue(l, !!e, a, !0);
        return;
      case "textarea":
        F("invalid", l), u = n = e = null;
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
                vl(l, t, i, c, a, null);
            }
        If(l, e, n, u);
        return;
      case "option":
        for (s in a)
          a.hasOwnProperty(s) && (e = a[s], e != null) && (s === "selected" ? l.selected = e && typeof e != "function" && typeof e != "symbol" : vl(l, t, s, e, a, null));
        return;
      case "dialog":
        F("beforetoggle", l), F("toggle", l), F("cancel", l), F("close", l);
        break;
      case "iframe":
      case "object":
        F("load", l);
        break;
      case "video":
      case "audio":
        for (e = 0; e < Dn.length; e++)
          F(Dn[e], l);
        break;
      case "image":
        F("error", l), F("load", l);
        break;
      case "details":
        F("toggle", l);
        break;
      case "embed":
      case "source":
      case "link":
        F("error", l), F("load", l);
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
                vl(l, t, y, e, a, null);
            }
        return;
      default:
        if (Ei(t)) {
          for (x in a)
            a.hasOwnProperty(x) && (e = a[x], e !== void 0 && ff(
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
      a.hasOwnProperty(c) && (e = a[c], e != null && vl(l, t, c, e, a, null));
  }
  function Jh(l, t, a, e) {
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
          var z = a[b];
          if (a.hasOwnProperty(b) && z != null)
            switch (b) {
              case "checked":
                break;
              case "value":
                break;
              case "defaultValue":
                s = z;
              default:
                e.hasOwnProperty(b) || vl(l, t, b, null, e, z);
            }
        }
        for (var g in e) {
          var b = e[g];
          if (z = a[g], e.hasOwnProperty(g) && (b != null || z != null))
            switch (g) {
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
                b !== z && vl(
                  l,
                  t,
                  g,
                  b,
                  e,
                  z
                );
            }
        }
        bi(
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
        b = i = c = g = null;
        for (u in a)
          if (s = a[u], a.hasOwnProperty(u) && s != null)
            switch (u) {
              case "value":
                break;
              case "multiple":
                b = s;
              default:
                e.hasOwnProperty(u) || vl(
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
                g = u;
                break;
              case "defaultValue":
                c = u;
                break;
              case "multiple":
                i = u;
              default:
                u !== s && vl(
                  l,
                  t,
                  n,
                  u,
                  e,
                  s
                );
            }
        t = c, a = i, e = b, g != null ? ue(l, !!a, g, !1) : !!e != !!a && (t != null ? ue(l, !!a, t, !0) : ue(l, !!a, a ? [] : "", !1));
        return;
      case "textarea":
        b = g = null;
        for (c in a)
          if (n = a[c], a.hasOwnProperty(c) && n != null && !e.hasOwnProperty(c))
            switch (c) {
              case "value":
                break;
              case "children":
                break;
              default:
                vl(l, t, c, null, e, n);
            }
        for (i in e)
          if (n = e[i], u = a[i], e.hasOwnProperty(i) && (n != null || u != null))
            switch (i) {
              case "value":
                g = n;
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
                n !== u && vl(l, t, i, n, e, u);
            }
        Ff(l, g, b);
        return;
      case "option":
        for (var D in a)
          g = a[D], a.hasOwnProperty(D) && g != null && !e.hasOwnProperty(D) && (D === "selected" ? l.selected = !1 : vl(
            l,
            t,
            D,
            null,
            e,
            g
          ));
        for (s in e)
          g = e[s], b = a[s], e.hasOwnProperty(s) && g !== b && (g != null || b != null) && (s === "selected" ? l.selected = g && typeof g != "function" && typeof g != "symbol" : vl(
            l,
            t,
            s,
            g,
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
        for (var G in a)
          g = a[G], a.hasOwnProperty(G) && g != null && !e.hasOwnProperty(G) && vl(l, t, G, null, e, g);
        for (y in e)
          if (g = e[y], b = a[y], e.hasOwnProperty(y) && g !== b && (g != null || b != null))
            switch (y) {
              case "children":
              case "dangerouslySetInnerHTML":
                if (g != null)
                  throw Error(o(137, t));
                break;
              default:
                vl(
                  l,
                  t,
                  y,
                  g,
                  e,
                  b
                );
            }
        return;
      default:
        if (Ei(t)) {
          for (var yl in a)
            g = a[yl], a.hasOwnProperty(yl) && g !== void 0 && !e.hasOwnProperty(yl) && ff(
              l,
              t,
              yl,
              void 0,
              e,
              g
            );
          for (x in e)
            g = e[x], b = a[x], !e.hasOwnProperty(x) || g === b || g === void 0 && b === void 0 || ff(
              l,
              t,
              x,
              g,
              e,
              b
            );
          return;
        }
    }
    for (var m in a)
      g = a[m], a.hasOwnProperty(m) && g != null && !e.hasOwnProperty(m) && vl(l, t, m, null, e, g);
    for (z in e)
      g = e[z], b = a[z], !e.hasOwnProperty(z) || g === b || g == null && b == null || vl(l, t, z, g, e, b);
  }
  function ad(l) {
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
  function kh() {
    if (typeof performance.getEntriesByType == "function") {
      for (var l = 0, t = 0, a = performance.getEntriesByType("resource"), e = 0; e < a.length; e++) {
        var n = a[e], u = n.transferSize, i = n.initiatorType, c = n.duration;
        if (u && c && ad(i)) {
          for (i = 0, c = n.responseEnd, e += 1; e < a.length; e++) {
            var s = a[e], y = s.startTime;
            if (y > c) break;
            var x = s.transferSize, z = s.initiatorType;
            x && ad(z) && (s = s.responseEnd, i += x * (s < c ? 1 : (c - y) / (s - y)));
          }
          if (--e, t += 8 * (u + i) / (n.duration / 1e3), l++, 10 < l) break;
        }
      }
      if (0 < l) return t / l / 1e6;
    }
    return navigator.connection && (l = navigator.connection.downlink, typeof l == "number") ? l : 5;
  }
  var sf = null, of = null;
  function ku(l) {
    return l.nodeType === 9 ? l : l.ownerDocument;
  }
  function ed(l) {
    switch (l) {
      case "http://www.w3.org/2000/svg":
        return 1;
      case "http://www.w3.org/1998/Math/MathML":
        return 2;
      default:
        return 0;
    }
  }
  function nd(l, t) {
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
  function rf(l, t) {
    return l === "textarea" || l === "noscript" || typeof t.children == "string" || typeof t.children == "number" || typeof t.children == "bigint" || typeof t.dangerouslySetInnerHTML == "object" && t.dangerouslySetInnerHTML !== null && t.dangerouslySetInnerHTML.__html != null;
  }
  var df = null;
  function Wh() {
    var l = window.event;
    return l && l.type === "popstate" ? l === df ? !1 : (df = l, !0) : (df = null, !1);
  }
  var ud = typeof setTimeout == "function" ? setTimeout : void 0, $h = typeof clearTimeout == "function" ? clearTimeout : void 0, id = typeof Promise == "function" ? Promise : void 0, Fh = typeof queueMicrotask == "function" ? queueMicrotask : typeof id < "u" ? function(l) {
    return id.resolve(null).then(l).catch(Ih);
  } : ud;
  function Ih(l) {
    setTimeout(function() {
      throw l;
    });
  }
  function Aa(l) {
    return l === "head";
  }
  function cd(l, t) {
    var a = t, e = 0;
    do {
      var n = a.nextSibling;
      if (l.removeChild(a), n && n.nodeType === 8)
        if (a = n.data, a === "/$" || a === "/&") {
          if (e === 0) {
            l.removeChild(n), Be(t);
            return;
          }
          e--;
        } else if (a === "$" || a === "$?" || a === "$~" || a === "$!" || a === "&")
          e++;
        else if (a === "html")
          Rn(l.ownerDocument.documentElement);
        else if (a === "head") {
          a = l.ownerDocument.head, Rn(a);
          for (var u = a.firstChild; u; ) {
            var i = u.nextSibling, c = u.nodeName;
            u[We] || c === "SCRIPT" || c === "STYLE" || c === "LINK" && u.rel.toLowerCase() === "stylesheet" || a.removeChild(u), u = i;
          }
        } else
          a === "body" && Rn(l.ownerDocument.body);
      a = n;
    } while (a);
    Be(t);
  }
  function fd(l, t) {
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
  function hf(l) {
    var t = l.firstChild;
    for (t && t.nodeType === 10 && (t = t.nextSibling); t; ) {
      var a = t;
      switch (t = t.nextSibling, a.nodeName) {
        case "HTML":
        case "HEAD":
        case "BODY":
          hf(a), pi(a);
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
  function Ph(l, t, a, e) {
    for (; l.nodeType === 1; ) {
      var n = a;
      if (l.nodeName.toLowerCase() !== t.toLowerCase()) {
        if (!e && (l.nodeName !== "INPUT" || l.type !== "hidden"))
          break;
      } else if (e) {
        if (!l[We])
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
  function lm(l, t, a) {
    if (t === "") return null;
    for (; l.nodeType !== 3; )
      if ((l.nodeType !== 1 || l.nodeName !== "INPUT" || l.type !== "hidden") && !a || (l = Ut(l.nextSibling), l === null)) return null;
    return l;
  }
  function sd(l, t) {
    for (; l.nodeType !== 8; )
      if ((l.nodeType !== 1 || l.nodeName !== "INPUT" || l.type !== "hidden") && !t || (l = Ut(l.nextSibling), l === null)) return null;
    return l;
  }
  function mf(l) {
    return l.data === "$?" || l.data === "$~";
  }
  function vf(l) {
    return l.data === "$!" || l.data === "$?" && l.ownerDocument.readyState !== "loading";
  }
  function tm(l, t) {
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
  function od(l) {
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
  function rd(l) {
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
  function dd(l, t, a) {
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
  function Rn(l) {
    for (var t = l.attributes; t.length; )
      l.removeAttributeNode(t[0]);
    pi(l);
  }
  var Dt = /* @__PURE__ */ new Map(), hd = /* @__PURE__ */ new Set();
  function Wu(l) {
    return typeof l.getRootNode == "function" ? l.getRootNode() : l.nodeType === 9 ? l : l.ownerDocument;
  }
  var ea = _.d;
  _.d = {
    f: am,
    r: em,
    D: nm,
    C: um,
    L: im,
    m: cm,
    X: sm,
    S: fm,
    M: om
  };
  function am() {
    var l = ea.f(), t = Gu();
    return l || t;
  }
  function em(l) {
    var t = ae(l);
    t !== null && t.tag === 5 && t.type === "form" ? Do(t) : ea.r(l);
  }
  var je = typeof document > "u" ? null : document;
  function md(l, t, a) {
    var e = je;
    if (e && typeof t == "string" && t) {
      var n = xt(t);
      n = 'link[rel="' + l + '"][href="' + n + '"]', typeof a == "string" && (n += '[crossorigin="' + a + '"]'), hd.has(n) || (hd.add(n), l = { rel: l, crossOrigin: a, href: t }, e.querySelector(n) === null && (t = e.createElement("link"), kl(t, "link", l), ql(t), e.head.appendChild(t)));
    }
  }
  function nm(l) {
    ea.D(l), md("dns-prefetch", l, null);
  }
  function um(l, t) {
    ea.C(l, t), md("preconnect", l, t);
  }
  function im(l, t, a) {
    ea.L(l, t, a);
    var e = je;
    if (e && l && t) {
      var n = 'link[rel="preload"][as="' + xt(t) + '"]';
      t === "image" && a && a.imageSrcSet ? (n += '[imagesrcset="' + xt(
        a.imageSrcSet
      ) + '"]', typeof a.imageSizes == "string" && (n += '[imagesizes="' + xt(
        a.imageSizes
      ) + '"]')) : n += '[href="' + xt(l) + '"]';
      var u = n;
      switch (t) {
        case "style":
          u = He(l);
          break;
        case "script":
          u = Le(l);
      }
      Dt.has(u) || (l = L(
        {
          rel: "preload",
          href: t === "image" && a && a.imageSrcSet ? void 0 : l,
          as: t
        },
        a
      ), Dt.set(u, l), e.querySelector(n) !== null || t === "style" && e.querySelector(Cn(u)) || t === "script" && e.querySelector(jn(u)) || (t = e.createElement("link"), kl(t, "link", l), ql(t), e.head.appendChild(t)));
    }
  }
  function cm(l, t) {
    ea.m(l, t);
    var a = je;
    if (a && l) {
      var e = t && typeof t.as == "string" ? t.as : "script", n = 'link[rel="modulepreload"][as="' + xt(e) + '"][href="' + xt(l) + '"]', u = n;
      switch (e) {
        case "audioworklet":
        case "paintworklet":
        case "serviceworker":
        case "sharedworker":
        case "worker":
        case "script":
          u = Le(l);
      }
      if (!Dt.has(u) && (l = L({ rel: "modulepreload", href: l }, t), Dt.set(u, l), a.querySelector(n) === null)) {
        switch (e) {
          case "audioworklet":
          case "paintworklet":
          case "serviceworker":
          case "sharedworker":
          case "worker":
          case "script":
            if (a.querySelector(jn(u)))
              return;
        }
        e = a.createElement("link"), kl(e, "link", l), ql(e), a.head.appendChild(e);
      }
    }
  }
  function fm(l, t, a) {
    ea.S(l, t, a);
    var e = je;
    if (e && l) {
      var n = ee(e).hoistableStyles, u = He(l);
      t = t || "default";
      var i = n.get(u);
      if (!i) {
        var c = { loading: 0, preload: null };
        if (i = e.querySelector(
          Cn(u)
        ))
          c.loading = 5;
        else {
          l = L(
            { rel: "stylesheet", href: l, "data-precedence": t },
            a
          ), (a = Dt.get(u)) && pf(l, a);
          var s = i = e.createElement("link");
          ql(s), kl(s, "link", l), s._p = new Promise(function(y, x) {
            s.onload = y, s.onerror = x;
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
  function sm(l, t) {
    ea.X(l, t);
    var a = je;
    if (a && l) {
      var e = ee(a).hoistableScripts, n = Le(l), u = e.get(n);
      u || (u = a.querySelector(jn(n)), u || (l = L({ src: l, async: !0 }, t), (t = Dt.get(n)) && gf(l, t), u = a.createElement("script"), ql(u), kl(u, "link", l), a.head.appendChild(u)), u = {
        type: "script",
        instance: u,
        count: 1,
        state: null
      }, e.set(n, u));
    }
  }
  function om(l, t) {
    ea.M(l, t);
    var a = je;
    if (a && l) {
      var e = ee(a).hoistableScripts, n = Le(l), u = e.get(n);
      u || (u = a.querySelector(jn(n)), u || (l = L({ src: l, async: !0, type: "module" }, t), (t = Dt.get(n)) && gf(l, t), u = a.createElement("script"), ql(u), kl(u, "link", l), a.head.appendChild(u)), u = {
        type: "script",
        instance: u,
        count: 1,
        state: null
      }, e.set(n, u));
    }
  }
  function vd(l, t, a, e) {
    var n = (n = k.current) ? Wu(n) : null;
    if (!n) throw Error(o(446));
    switch (l) {
      case "meta":
      case "title":
        return null;
      case "style":
        return typeof a.precedence == "string" && typeof a.href == "string" ? (t = He(a.href), a = ee(
          n
        ).hoistableStyles, e = a.get(t), e || (e = {
          type: "style",
          instance: null,
          count: 0,
          state: null
        }, a.set(t, e)), e) : { type: "void", instance: null, count: 0, state: null };
      case "link":
        if (a.rel === "stylesheet" && typeof a.href == "string" && typeof a.precedence == "string") {
          l = He(a.href);
          var u = ee(
            n
          ).hoistableStyles, i = u.get(l);
          if (i || (n = n.ownerDocument || n, i = {
            type: "stylesheet",
            instance: null,
            count: 0,
            state: { loading: 0, preload: null }
          }, u.set(l, i), (u = n.querySelector(
            Cn(l)
          )) && !u._p && (i.instance = u, i.state.loading = 5), Dt.has(l) || (a = {
            rel: "preload",
            as: "style",
            href: a.href,
            crossOrigin: a.crossOrigin,
            integrity: a.integrity,
            media: a.media,
            hrefLang: a.hrefLang,
            referrerPolicy: a.referrerPolicy
          }, Dt.set(l, a), u || rm(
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
        return t = a.async, a = a.src, typeof a == "string" && t && typeof t != "function" && typeof t != "symbol" ? (t = Le(a), a = ee(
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
  function He(l) {
    return 'href="' + xt(l) + '"';
  }
  function Cn(l) {
    return 'link[rel="stylesheet"][' + l + "]";
  }
  function yd(l) {
    return L({}, l, {
      "data-precedence": l.precedence,
      precedence: null
    });
  }
  function rm(l, t, a, e) {
    l.querySelector('link[rel="preload"][as="style"][' + t + "]") ? e.loading = 1 : (t = l.createElement("link"), e.preload = t, t.addEventListener("load", function() {
      return e.loading |= 1;
    }), t.addEventListener("error", function() {
      return e.loading |= 2;
    }), kl(t, "link", a), ql(t), l.head.appendChild(t));
  }
  function Le(l) {
    return '[src="' + xt(l) + '"]';
  }
  function jn(l) {
    return "script[async]" + l;
  }
  function pd(l, t, a) {
    if (t.count++, t.instance === null)
      switch (t.type) {
        case "style":
          var e = l.querySelector(
            'style[data-href~="' + xt(a.href) + '"]'
          );
          if (e)
            return t.instance = e, ql(e), e;
          var n = L({}, a, {
            "data-href": a.href,
            "data-precedence": a.precedence,
            href: null,
            precedence: null
          });
          return e = (l.ownerDocument || l).createElement(
            "style"
          ), ql(e), kl(e, "style", n), $u(e, a.precedence, l), t.instance = e;
        case "stylesheet":
          n = He(a.href);
          var u = l.querySelector(
            Cn(n)
          );
          if (u)
            return t.state.loading |= 4, t.instance = u, ql(u), u;
          e = yd(a), (n = Dt.get(n)) && pf(e, n), u = (l.ownerDocument || l).createElement("link"), ql(u);
          var i = u;
          return i._p = new Promise(function(c, s) {
            i.onload = c, i.onerror = s;
          }), kl(u, "link", e), t.state.loading |= 4, $u(u, a.precedence, l), t.instance = u;
        case "script":
          return u = Le(a.src), (n = l.querySelector(
            jn(u)
          )) ? (t.instance = n, ql(n), n) : (e = a, (n = Dt.get(u)) && (e = L({}, a), gf(e, n)), l = l.ownerDocument || l, n = l.createElement("script"), ql(n), kl(n, "link", e), l.head.appendChild(n), t.instance = n);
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
  function pf(l, t) {
    l.crossOrigin == null && (l.crossOrigin = t.crossOrigin), l.referrerPolicy == null && (l.referrerPolicy = t.referrerPolicy), l.title == null && (l.title = t.title);
  }
  function gf(l, t) {
    l.crossOrigin == null && (l.crossOrigin = t.crossOrigin), l.referrerPolicy == null && (l.referrerPolicy = t.referrerPolicy), l.integrity == null && (l.integrity = t.integrity);
  }
  var Fu = null;
  function gd(l, t, a) {
    if (Fu === null) {
      var e = /* @__PURE__ */ new Map(), n = Fu = /* @__PURE__ */ new Map();
      n.set(a, e);
    } else
      n = Fu, e = n.get(a), e || (e = /* @__PURE__ */ new Map(), n.set(a, e));
    if (e.has(l)) return e;
    for (e.set(l, null), a = a.getElementsByTagName(l), n = 0; n < a.length; n++) {
      var u = a[n];
      if (!(u[We] || u[Vl] || l === "link" && u.getAttribute("rel") === "stylesheet") && u.namespaceURI !== "http://www.w3.org/2000/svg") {
        var i = u.getAttribute(t) || "";
        i = l + i;
        var c = e.get(i);
        c ? c.push(u) : e.set(i, [u]);
      }
    }
    return e;
  }
  function bd(l, t, a) {
    l = l.ownerDocument || l, l.head.insertBefore(
      a,
      t === "title" ? l.querySelector("head > title") : null
    );
  }
  function dm(l, t, a) {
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
  function Sd(l) {
    return !(l.type === "stylesheet" && (l.state.loading & 3) === 0);
  }
  function hm(l, t, a, e) {
    if (a.type === "stylesheet" && (typeof e.media != "string" || matchMedia(e.media).matches !== !1) && (a.state.loading & 4) === 0) {
      if (a.instance === null) {
        var n = He(e.href), u = t.querySelector(
          Cn(n)
        );
        if (u) {
          t = u._p, t !== null && typeof t == "object" && typeof t.then == "function" && (l.count++, l = Iu.bind(l), t.then(l, l)), a.state.loading |= 4, a.instance = u, ql(u);
          return;
        }
        u = t.ownerDocument || t, e = yd(e), (n = Dt.get(n)) && pf(e, n), u = u.createElement("link"), ql(u);
        var i = u;
        i._p = new Promise(function(c, s) {
          i.onload = c, i.onerror = s;
        }), kl(u, "link", e), a.instance = u;
      }
      l.stylesheets === null && (l.stylesheets = /* @__PURE__ */ new Map()), l.stylesheets.set(a, t), (t = a.state.preload) && (a.state.loading & 3) === 0 && (l.count++, a = Iu.bind(l), t.addEventListener("load", a), t.addEventListener("error", a));
    }
  }
  var bf = 0;
  function mm(l, t) {
    return l.stylesheets && l.count === 0 && li(l, l.stylesheets), 0 < l.count || 0 < l.imgCount ? function(a) {
      var e = setTimeout(function() {
        if (l.stylesheets && li(l, l.stylesheets), l.unsuspend) {
          var u = l.unsuspend;
          l.unsuspend = null, u();
        }
      }, 6e4 + t);
      0 < l.imgBytes && bf === 0 && (bf = 62500 * kh());
      var n = setTimeout(
        function() {
          if (l.waitingForImages = !1, l.count === 0 && (l.stylesheets && li(l, l.stylesheets), l.unsuspend)) {
            var u = l.unsuspend;
            l.unsuspend = null, u();
          }
        },
        (l.imgBytes > bf ? 50 : 800) + t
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
    l.stylesheets = null, l.unsuspend !== null && (l.count++, Pu = /* @__PURE__ */ new Map(), t.forEach(vm, l), Pu = null, Iu.call(l));
  }
  function vm(l, t) {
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
  var Hn = {
    $$typeof: Ol,
    Provider: null,
    Consumer: null,
    _currentValue: q,
    _currentValue2: q,
    _threadCount: 0
  };
  function ym(l, t, a, e, n, u, i, c, s) {
    this.tag = 1, this.containerInfo = l, this.pingCache = this.current = this.pendingChildren = null, this.timeoutHandle = -1, this.callbackNode = this.next = this.pendingContext = this.context = this.cancelPendingCommit = null, this.callbackPriority = 0, this.expirationTimes = hi(-1), this.entangledLanes = this.shellSuspendCounter = this.errorRecoveryDisabledLanes = this.expiredLanes = this.warmLanes = this.pingedLanes = this.suspendedLanes = this.pendingLanes = 0, this.entanglements = hi(0), this.hiddenUpdates = hi(null), this.identifierPrefix = e, this.onUncaughtError = n, this.onCaughtError = u, this.onRecoverableError = i, this.pooledCache = null, this.pooledCacheLanes = 0, this.formState = s, this.incompleteTransitions = /* @__PURE__ */ new Map();
  }
  function Ed(l, t, a, e, n, u, i, c, s, y, x, z) {
    return l = new ym(
      l,
      t,
      a,
      i,
      s,
      y,
      x,
      z,
      c
    ), t = 1, u === !0 && (t |= 24), u = mt(3, null, null, t), l.current = u, u.stateNode = l, t = Fi(), t.refCount++, l.pooledCache = t, t.refCount++, u.memoizedState = {
      element: e,
      isDehydrated: a,
      cache: t
    }, tc(u), l;
  }
  function xd(l) {
    return l ? (l = he, l) : he;
  }
  function Ad(l, t, a, e, n, u) {
    n = xd(n), e.context === null ? e.context = n : e.pendingContext = n, e = da(t), e.payload = { element: a }, u = u === void 0 ? null : u, u !== null && (e.callback = u), a = ha(l, e, t), a !== null && (st(a, l, t), hn(a, l, t));
  }
  function Td(l, t) {
    if (l = l.memoizedState, l !== null && l.dehydrated !== null) {
      var a = l.retryLane;
      l.retryLane = a !== 0 && a < t ? a : t;
    }
  }
  function Sf(l, t) {
    Td(l, t), (l = l.alternate) && Td(l, t);
  }
  function zd(l) {
    if (l.tag === 13 || l.tag === 31) {
      var t = La(l, 67108864);
      t !== null && st(t, l, 67108864), Sf(l, 67108864);
    }
  }
  function Nd(l) {
    if (l.tag === 13 || l.tag === 31) {
      var t = bt();
      t = mi(t);
      var a = La(l, t);
      a !== null && st(a, l, t), Sf(l, t);
    }
  }
  var ti = !0;
  function pm(l, t, a, e) {
    var n = E.T;
    E.T = null;
    var u = _.p;
    try {
      _.p = 2, Ef(l, t, a, e);
    } finally {
      _.p = u, E.T = n;
    }
  }
  function gm(l, t, a, e) {
    var n = E.T;
    E.T = null;
    var u = _.p;
    try {
      _.p = 8, Ef(l, t, a, e);
    } finally {
      _.p = u, E.T = n;
    }
  }
  function Ef(l, t, a, e) {
    if (ti) {
      var n = xf(e);
      if (n === null)
        cf(
          l,
          t,
          e,
          ai,
          a
        ), Od(l, e);
      else if (Sm(
        n,
        l,
        t,
        a,
        e
      ))
        e.stopPropagation();
      else if (Od(l, e), t & 4 && -1 < bm.indexOf(l)) {
        for (; n !== null; ) {
          var u = ae(n);
          if (u !== null)
            switch (u.tag) {
              case 3:
                if (u = u.stateNode, u.current.memoizedState.isDehydrated) {
                  var i = Ma(u.pendingLanes);
                  if (i !== 0) {
                    var c = u;
                    for (c.pendingLanes |= 2, c.entangledLanes |= 2; i; ) {
                      var s = 1 << 31 - dt(i);
                      c.entanglements[1] |= s, i &= ~s;
                    }
                    Yt(u), (il & 6) === 0 && (Yu = H() + 500, Un(0));
                  }
                }
                break;
              case 31:
              case 13:
                c = La(u, 2), c !== null && st(c, u, 2), Gu(), Sf(u, 2);
            }
          if (u = xf(e), u === null && cf(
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
        cf(
          l,
          t,
          e,
          null,
          a
        );
    }
  }
  function xf(l) {
    return l = Ai(l), Af(l);
  }
  var ai = null;
  function Af(l) {
    if (ai = null, l = te(l), l !== null) {
      var t = Y(l);
      if (t === null) l = null;
      else {
        var a = t.tag;
        if (a === 13) {
          if (l = Q(t), l !== null) return l;
          l = null;
        } else if (a === 31) {
          if (l = el(t), l !== null) return l;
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
  function _d(l) {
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
        switch (Ve()) {
          case Kn:
            return 2;
          case Ke:
            return 8;
          case Pa:
          case u0:
            return 32;
          case Lf:
            return 268435456;
          default:
            return 32;
        }
      default:
        return 32;
    }
  }
  var Tf = !1, Ta = null, za = null, Na = null, Ln = /* @__PURE__ */ new Map(), Bn = /* @__PURE__ */ new Map(), _a = [], bm = "mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset".split(
    " "
  );
  function Od(l, t) {
    switch (l) {
      case "focusin":
      case "focusout":
        Ta = null;
        break;
      case "dragenter":
      case "dragleave":
        za = null;
        break;
      case "mouseover":
      case "mouseout":
        Na = null;
        break;
      case "pointerover":
      case "pointerout":
        Ln.delete(t.pointerId);
        break;
      case "gotpointercapture":
      case "lostpointercapture":
        Bn.delete(t.pointerId);
    }
  }
  function Yn(l, t, a, e, n, u) {
    return l === null || l.nativeEvent !== u ? (l = {
      blockedOn: t,
      domEventName: a,
      eventSystemFlags: e,
      nativeEvent: u,
      targetContainers: [n]
    }, t !== null && (t = ae(t), t !== null && zd(t)), l) : (l.eventSystemFlags |= e, t = l.targetContainers, n !== null && t.indexOf(n) === -1 && t.push(n), l);
  }
  function Sm(l, t, a, e, n) {
    switch (t) {
      case "focusin":
        return Ta = Yn(
          Ta,
          l,
          t,
          a,
          e,
          n
        ), !0;
      case "dragenter":
        return za = Yn(
          za,
          l,
          t,
          a,
          e,
          n
        ), !0;
      case "mouseover":
        return Na = Yn(
          Na,
          l,
          t,
          a,
          e,
          n
        ), !0;
      case "pointerover":
        var u = n.pointerId;
        return Ln.set(
          u,
          Yn(
            Ln.get(u) || null,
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
          Yn(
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
  function Ud(l) {
    var t = te(l.target);
    if (t !== null) {
      var a = Y(t);
      if (a !== null) {
        if (t = a.tag, t === 13) {
          if (t = Q(a), t !== null) {
            l.blockedOn = t, Qf(l.priority, function() {
              Nd(a);
            });
            return;
          }
        } else if (t === 31) {
          if (t = el(a), t !== null) {
            l.blockedOn = t, Qf(l.priority, function() {
              Nd(a);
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
      var a = xf(l.nativeEvent);
      if (a === null) {
        a = l.nativeEvent;
        var e = new a.constructor(
          a.type,
          a
        );
        xi = e, a.target.dispatchEvent(e), xi = null;
      } else
        return t = ae(a), t !== null && zd(t), l.blockedOn = a, !1;
      t.shift();
    }
    return !0;
  }
  function Dd(l, t, a) {
    ei(l) && a.delete(t);
  }
  function Em() {
    Tf = !1, Ta !== null && ei(Ta) && (Ta = null), za !== null && ei(za) && (za = null), Na !== null && ei(Na) && (Na = null), Ln.forEach(Dd), Bn.forEach(Dd);
  }
  function ni(l, t) {
    l.blockedOn === t && (l.blockedOn = null, Tf || (Tf = !0, f.unstable_scheduleCallback(
      f.unstable_NormalPriority,
      Em
    )));
  }
  var ui = null;
  function Md(l) {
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
          var u = ae(a);
          u !== null && (l.splice(t, 3), t -= 3, Ec(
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
  function Be(l) {
    function t(s) {
      return ni(s, l);
    }
    Ta !== null && ni(Ta, l), za !== null && ni(za, l), Na !== null && ni(Na, l), Ln.forEach(t), Bn.forEach(t);
    for (var a = 0; a < _a.length; a++) {
      var e = _a[a];
      e.blockedOn === l && (e.blockedOn = null);
    }
    for (; 0 < _a.length && (a = _a[0], a.blockedOn === null); )
      Ud(a), a.blockedOn === null && _a.shift();
    if (a = (l.ownerDocument || l).$$reactFormReplay, a != null)
      for (e = 0; e < a.length; e += 3) {
        var n = a[e], u = a[e + 1], i = n[et] || null;
        if (typeof u == "function")
          i || Md(a);
        else if (i) {
          var c = null;
          if (u && u.hasAttribute("formAction")) {
            if (n = u, i = u[et] || null)
              c = i.formAction;
            else if (Af(n) !== null) continue;
          } else c = i.action;
          typeof c == "function" ? a[e + 1] = c : (a.splice(e, 3), e -= 3), Md(a);
        }
      }
  }
  function Rd() {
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
  function zf(l) {
    this._internalRoot = l;
  }
  ii.prototype.render = zf.prototype.render = function(l) {
    var t = this._internalRoot;
    if (t === null) throw Error(o(409));
    var a = t.current, e = bt();
    Ad(a, e, l, t, null, null);
  }, ii.prototype.unmount = zf.prototype.unmount = function() {
    var l = this._internalRoot;
    if (l !== null) {
      this._internalRoot = null;
      var t = l.containerInfo;
      Ad(l.current, 2, null, l, null, null), Gu(), t[le] = null;
    }
  };
  function ii(l) {
    this._internalRoot = l;
  }
  ii.prototype.unstable_scheduleHydration = function(l) {
    if (l) {
      var t = Xf();
      l = { blockedOn: null, target: l, priority: t };
      for (var a = 0; a < _a.length && t !== 0 && t < _a[a].priority; a++) ;
      _a.splice(a, 0, l), a === 0 && Ud(l);
    }
  };
  var Cd = p.version;
  if (Cd !== "19.2.3")
    throw Error(
      o(
        527,
        Cd,
        "19.2.3"
      )
    );
  _.findDOMNode = function(l) {
    var t = l._reactInternals;
    if (t === void 0)
      throw typeof l.render == "function" ? Error(o(188)) : (l = Object.keys(l).join(","), Error(o(268, l)));
    return l = T(t), l = l !== null ? Z(l) : null, l = l === null ? null : l.stateNode, l;
  };
  var xm = {
    bundleType: 0,
    version: "19.2.3",
    rendererPackageName: "react-dom",
    currentDispatcherRef: E,
    reconcilerVersion: "19.2.3"
  };
  if (typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ < "u") {
    var ci = __REACT_DEVTOOLS_GLOBAL_HOOK__;
    if (!ci.isDisabled && ci.supportsFiber)
      try {
        we = ci.inject(
          xm
        ), rt = ci;
      } catch {
      }
  }
  return Gn.createRoot = function(l, t) {
    if (!C(l)) throw Error(o(299));
    var a = !1, e = "", n = Go, u = Xo, i = Qo;
    return t != null && (t.unstable_strictMode === !0 && (a = !0), t.identifierPrefix !== void 0 && (e = t.identifierPrefix), t.onUncaughtError !== void 0 && (n = t.onUncaughtError), t.onCaughtError !== void 0 && (u = t.onCaughtError), t.onRecoverableError !== void 0 && (i = t.onRecoverableError)), t = Ed(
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
      Rd
    ), l[le] = t.current, uf(l), new zf(t);
  }, Gn.hydrateRoot = function(l, t, a) {
    if (!C(l)) throw Error(o(299));
    var e = !1, n = "", u = Go, i = Xo, c = Qo, s = null;
    return a != null && (a.unstable_strictMode === !0 && (e = !0), a.identifierPrefix !== void 0 && (n = a.identifierPrefix), a.onUncaughtError !== void 0 && (u = a.onUncaughtError), a.onCaughtError !== void 0 && (i = a.onCaughtError), a.onRecoverableError !== void 0 && (c = a.onRecoverableError), a.formState !== void 0 && (s = a.formState)), t = Ed(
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
      Rd
    ), t.context = xd(null), a = t.current, e = bt(), e = mi(e), n = da(e), n.callback = null, ha(a, n, e), a = e, t.current.lanes = a, ke(t, a), Yt(t), l[le] = t.current, uf(l), new ii(t);
  }, Gn.version = "19.2.3", Gn;
}
var Zd;
function Rm() {
  if (Zd) return _f.exports;
  Zd = 1;
  function f() {
    if (!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ > "u" || typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE != "function"))
      try {
        __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(f);
      } catch (p) {
        console.error(p);
      }
  }
  return f(), _f.exports = Mm(), _f.exports;
}
var Cm = Rm(), tl = jf();
const jm = (f) => f.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase(), Hm = (f) => f.replace(
  /^([A-Z])|[\s-_]+(\w)/g,
  (p, S, o) => o ? o.toUpperCase() : S.toLowerCase()
), Vd = (f) => {
  const p = Hm(f);
  return p.charAt(0).toUpperCase() + p.slice(1);
}, wd = (...f) => f.filter((p, S, o) => !!p && p.trim() !== "" && o.indexOf(p) === S).join(" ").trim(), Lm = (f) => {
  for (const p in f)
    if (p.startsWith("aria-") || p === "role" || p === "title")
      return !0;
};
var Bm = {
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
const Ym = tl.forwardRef(
  ({
    color: f = "currentColor",
    size: p = 24,
    strokeWidth: S = 2,
    absoluteStrokeWidth: o,
    className: C = "",
    children: Y,
    iconNode: Q,
    ...el
  }, U) => tl.createElement(
    "svg",
    {
      ref: U,
      ...Bm,
      width: p,
      height: p,
      stroke: f,
      strokeWidth: o ? Number(S) * 24 / Number(p) : S,
      className: wd("lucide", C),
      ...!Y && !Lm(el) && { "aria-hidden": "true" },
      ...el
    },
    [
      ...Q.map(([T, Z]) => tl.createElement(T, Z)),
      ...Array.isArray(Y) ? Y : [Y]
    ]
  )
);
const $a = (f, p) => {
  const S = tl.forwardRef(
    ({ className: o, ...C }, Y) => tl.createElement(Ym, {
      ref: Y,
      iconNode: p,
      className: wd(
        `lucide-${jm(Vd(f))}`,
        `lucide-${f}`,
        o
      ),
      ...C
    })
  );
  return S.displayName = Vd(f), S;
};
const qm = [
  [
    "path",
    {
      d: "M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2",
      key: "169zse"
    }
  ]
], fi = $a("activity", qm);
const Gm = [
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
], Xm = $a("clipboard-list", Gm);
const Qm = [
  ["path", { d: "m9 10 3-3 3 3", key: "11gsxs" }],
  ["path", { d: "M12 13V7", key: "h0r20n" }],
  ["rect", { width: "20", height: "14", x: "2", y: "3", rx: "2", key: "48i651" }],
  ["path", { d: "M12 17v4", key: "1riwvh" }],
  ["path", { d: "M8 21h8", key: "1ev6f3" }]
], Zm = $a("monitor-up", Qm);
const Vm = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }],
  ["path", { d: "M9 3v18", key: "fh3hqa" }],
  ["path", { d: "m16 15-3-3 3-3", key: "14y99z" }]
], Km = $a("panel-left-close", Vm);
const wm = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }],
  ["path", { d: "M9 3v18", key: "fh3hqa" }],
  ["path", { d: "m14 9 3 3-3 3", key: "8010ee" }]
], Jm = $a("panel-left-open", wm);
const km = [
  [
    "path",
    {
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "M12 8v4", key: "1got3b" }],
  ["path", { d: "M12 16h.01", key: "1drbdi" }]
], Wm = $a("shield-alert", km);
const $m = [
  ["circle", { cx: "12", cy: "8", r: "5", key: "1hypcn" }],
  ["path", { d: "M20 21a8 8 0 0 0-16 0", key: "rfgkzh" }]
], Jd = $a("user-round", $m), kd = "登录状态待确认", Fm = {
  IDLE: "等待开始",
  RUNNING: "正在采集",
  PAUSED: "已暂停",
  BLOCKED: "需要人工处理",
  COMPLETED: "已完成",
  CANCELLED: "已取消"
}, Im = {
  SEARCH: "搜索条件",
  RESULTS: "读取候选",
  PROFILE_ENTRY: "进入人物资料",
  PROFILE_SECTION: "读取人物资料",
  COMPANY: "读取公司资料",
  COMMIT: "保存联系人",
  ADVANCE: "准备下一位"
}, Pm = {
  START: "填写条件并开始",
  CONTINUE: "继续采集",
  PROFILE: "读取当前人物",
  RESULTS: "返回候选列表",
  RERUN_CURRENT: "从当前人物主页重新执行",
  USER_REVIEW: "请检查右侧页面后人工处理",
  RESULTS_CONTEXT: "查看采集结果"
};
function Wd(f, { hasController: p = !1 } = {}) {
  const S = tt(f.task) ? f.task : tt(f.job) ? f.job : {}, o = tt(f.browser) ? f.browser : {}, C = ol(f.executionMode) ?? "PREVIEW_READONLY", Y = tt(f.browserBridge) ? f.browserBridge : {}, Q = tt(f.counts) ? f.counts : S, el = Xn(Q.target ?? Q.total), U = av({
    total: el,
    completed: Xn(Q.completed),
    failed: Xn(Q.failed),
    needsHuman: Xn(Q.blocked ?? Q.needsHuman)
  }), T = ol(f.status ?? S.status) ?? "IDLE", Z = tt(f.currentContact) ? f.currentContact : null, L = ol(f.taskId ?? S.taskId);
  return {
    bridge: Y,
    bridgeMode: C === "BROWSER_BRIDGE",
    bridgeAuthenticated: ol(Y.status) === "AUTHENTICATED",
    account: ev(tt(f.account) ? f.account : null, o),
    browser: o,
    counts: Q,
    total: el,
    progress: U,
    fields: uv(
      tt(f.currentRecord) ? f.currentRecord : null,
      Array.isArray(f.currentEvidence) ? f.currentEvidence : []
    ),
    recent: cv(Array.isArray(f.recentResults) ? f.recentResults.filter(tt) : []),
    status: T,
    statusLabel: Fm[T] ?? T,
    phaseLabel: Im[ol(f.phase ?? S.phase) ?? ""] ?? "等待开始",
    operator: ol(f.currentOperatorLabel) ?? "等待下一步",
    controlled: C === "ELECTRON_CONTROLLED" && p,
    availability: tt(f.controlAvailability) ? f.controlAvailability : {},
    taskId: L,
    epoch: Xn(f.epoch ?? S.epoch),
    needsHuman: T === "BLOCKED" || o.needsHuman === !0 || U.needsHuman > 0,
    contactName: L ? (Z && ol(Z.fullName)) ?? "当前联系人" : "等待开始",
    blockedReason: ol(f.blockedReason ?? S.blockedReason),
    nextStepLabel: Pm[ol(f.safeNextStep ?? S.safeNextStep) ?? ""] ?? "请人工确认"
  };
}
function lv(f) {
  return {
    UNPAIRED: "尚未连接",
    PAIRING: "正在配对",
    WAITING_FOR_LOGIN: "等待你登录",
    SECURITY_CHECK: "等待你完成安全验证",
    UNKNOWN: "页面状态待确认"
  }[f] ?? "等待连接";
}
const tv = [
  ["fullName", "联系人姓名"],
  ["title", "当前职位"],
  ["companyName", "所属公司"],
  ["linkedinUrl", "LinkedIn 主页"],
  ["sourceUrl", "采集来源"],
  ["collectedAt", "采集时间"]
];
function av(f) {
  const p = si(f.completed), S = si(f.failed), o = si(f.needsHuman), C = si(f.total), Y = p + S, Q = C === 0 ? 0 : Math.min(100, Math.max(0, Math.round(Y / C * 100)));
  return { processed: Y, pending: Math.max(0, C - Y), percent: Q, needsHuman: o };
}
function ev(f, p) {
  const S = p.status === "已登录", o = p.status === kd;
  return !f || !S ? {
    name: S ? "正在读取账号资料" : o ? "登录状态待确认" : "尚未登录",
    role: S ? "等待资料页返回" : o ? "当前页面无法判定，请打开领英首页或个人主页" : "请在右侧登录 LinkedIn",
    company: null,
    location: null,
    observedAt: null,
    avatarAvailable: !1,
    avatarUrl: null
  } : {
    name: ol(f.fullName) ?? "账号资料未返回",
    role: ol(f.title) ? `资料声明职位：${ol(f.title)}` : ol(f.headline) ?? "职位尚未声明",
    company: ol(f.companyName) ? `资料声明公司：${ol(f.companyName)}` : null,
    location: ol(f.location),
    observedAt: ol(f.observedAt),
    avatarAvailable: f.avatarAvailable === !0,
    avatarUrl: nv(f.avatarUrl)
  };
}
function nv(f) {
  const p = ol(f);
  if (!p) return null;
  try {
    const S = new URL(p);
    return S.protocol !== "https:" ? null : /^(?:[^.]+\.)*licdn\.(?:com|cn)$/u.test(S.hostname) ? S.href : null;
  } catch {
    return null;
  }
}
function uv(f, p = []) {
  const S = iv(f), o = tt(S?.fieldStates) ? S.fieldStates : null, C = p.length > 0 ? p : Array.isArray(f?.evidence) ? f.evidence : [];
  return tv.map(([Y, Q]) => {
    const el = ol(S?.[Y]), U = C.find((T) => tt(T) && T.field === Y);
    return {
      key: Y,
      name: Q,
      value: el,
      valueLabel: el ?? "尚未获取",
      status: ol(o?.[Y]) ?? "等待获取",
      evidence: tt(U) ? ol(U.excerpt) : null
    };
  });
}
function iv(f) {
  if (!f) return null;
  if (!tt(f.identity)) return f;
  const p = Array.isArray(f.currentRoles) ? f.currentRoles.filter(tt) : [], S = p.length === 1 ? p[0] : null;
  return {
    fullName: f.identity.fullName ?? null,
    title: S?.title ?? null,
    companyName: S?.companyName ?? null,
    linkedinUrl: f.canonicalProfileUrl ?? null,
    sourceUrl: f.canonicalProfileUrl ?? null,
    collectedAt: f.observedAt ?? null,
    fieldStates: p.length > 1 ? { title: "未知", companyName: "未知" } : f.fieldStates,
    evidence: f.evidence
  };
}
function cv(f) {
  return f.map((p, S) => ({
    recordId: ol(p.recordId) ?? `record-${S}`,
    name: ol(p.fullName) ?? "未命名联系人",
    title: ol(p.title) ?? "职位尚未获取",
    company: ol(p.companyName) ?? "公司尚未获取",
    linkedinUrl: ol(p.linkedinUrl),
    sourceUrl: ol(p.sourceUrl),
    collectedAt: ol(p.collectedAt),
    status: ol(p.status) ?? "状态未知"
  }));
}
function ol(f) {
  return typeof f == "string" && f.trim() !== "" ? f : null;
}
function tt(f) {
  return f !== null && typeof f == "object" && !Array.isArray(f);
}
function si(f) {
  return Number.isFinite(f) && f >= 0 ? f : 0;
}
function Xn(f) {
  return typeof f == "number" && Number.isFinite(f) && f >= 0 ? f : 0;
}
const fv = [
  ["PERSON_BASIC", "基础资料"],
  ["ABOUT", "简介"],
  ["EXPERIENCE", "经历"],
  ["EDUCATION", "教育"],
  ["SKILLS", "技能"],
  ["CONTACTS", "联系方式"],
  ["ACTIVITIES", "近期动态"],
  ["COMPANY_OVERVIEW", "公司概览"]
], sv = ["5", "10", "20"], ov = ["5", "10", "20"], rv = "正在读取账号资料", dv = "账号资料未返回";
function hv(f) {
  return f.observedAt ? `/api/account/avatar?v=${encodeURIComponent(f.observedAt)}` : null;
}
function mv({
  state: f,
  controller: p,
  liveControls: S = null,
  liveLog: o = [],
  statusLabelOverride: C = null,
  view: Y,
  focusLogin: Q = !1,
  onFocusLogin: el,
  onExitFocus: U,
  eyebrow: T = "领英 · 本地采集",
  headerSlot: Z,
  avatarSrc: L = hv,
  readonlyNote: rl = "仅桌面应用可执行采集；当前为本机只读预览。",
  showFocusControls: Bl = !0,
  roundSearchLabel: Cl = null
}) {
  const Al = Y ?? Wd(
    f.runtime,
    { hasController: p !== null }
  ), { account: bl, browser: Yl, counts: Pl, total: Ol, progress: Xl, fields: ot, recent: dl, status: X, statusLabel: jl, phaseLabel: Hl, operator: Ql, controlled: hl, availability: gl, taskId: $l, epoch: at, needsHuman: Fl } = Al, E = S !== null, [_, q] = tl.useState(""), [M, W] = tl.useState(""), [d, N] = tl.useState(""), [O, R] = tl.useState("5"), [V, k] = tl.useState("3"), [al, Zl] = tl.useState(["PERSON_BASIC", "EXPERIENCE"]), [cl, St] = tl.useState(!1), [Ua, Ge] = tl.useState(!1), Fa = oi(Pl.completed), Mt = oi(Pl.failed), Da = Ol, Ia = Da === 0 ? 0 : Math.min(100, Math.round(Fa / Da * 100)), Zn = X === "COMPLETED" || X === "CANCELLED", Vn = E && bl.name === rv, Xe = E && bl.role === "职位尚未声明" ? "——" : bl.role, Qe = E && bl.name === dv ? "已登录" : bl.name, qt = tl.useMemo(() => S ? { start: S.canStart, pause: !1, rerun: !1, end: !1 } : {
    start: hl && gl.startTask !== !1 && X === "IDLE" && _.trim().length > 0,
    pause: hl && gl.pauseAndTakeOver !== !1 && X === "RUNNING" && $l !== null,
    rerun: hl && gl.rerunCurrent !== !1 && X === "PAUSED" && $l !== null,
    end: hl && gl.endTask !== !1 && X === "RUNNING" && $l !== null
  }, [gl, hl, $l, _, X, S]);
  async function di(H) {
    if (H.preventDefault(), !!qt.start) {
      if (S) {
        St(!0);
        try {
          await S.onStart(Number(O), _.trim());
        } finally {
          St(!1);
        }
        return;
      }
      if (p) {
        St(!0);
        try {
          await p.startTask({
            requestNonce: `renderer-${Date.now()}-${Math.random().toString(36).slice(2)}`,
            search: { keyword: _.trim(), title: M.trim(), location: d.trim() },
            scope: [...al].sort(),
            targetCount: Number(O),
            activityLimit: Number(V)
          });
        } finally {
          St(!1);
        }
      }
    }
  }
  async function Ze(H) {
    if (!(!p || !$l || cl) && !(H === "endTask" && typeof window.confirm == "function" && !window.confirm("确认结束当前采集任务？已保存的联系人会保留。"))) {
      St(!0);
      try {
        await p[H]({ taskId: $l, expectedEpoch: at });
      } finally {
        St(!1);
      }
    }
  }
  return /* @__PURE__ */ h.jsxs("aside", { className: "guided-panel", "aria-label": "采集任务面板", children: [
    /* @__PURE__ */ h.jsxs("header", { className: "panel-header collection-header", children: [
      Z,
      /* @__PURE__ */ h.jsxs("div", { className: "panel-header-title-row", children: [
        /* @__PURE__ */ h.jsxs("div", { children: [
          /* @__PURE__ */ h.jsx("span", { className: "eyebrow", children: T }),
          /* @__PURE__ */ h.jsx("h1", { children: "领英采集工作台" }),
          /* @__PURE__ */ h.jsx("h2", { className: "sr-only", children: "AI 实时采集" })
        ] }),
        /* @__PURE__ */ h.jsxs("div", { className: "header-actions", children: [
          Bl && (Q ? /* @__PURE__ */ h.jsx("button", { type: "button", className: "focus-exit", onClick: U, children: "退出专注" }) : /* @__PURE__ */ h.jsx("button", { type: "button", className: "focus-login", onClick: el, children: "专注登录/验证" })),
          /* @__PURE__ */ h.jsx("span", { className: `collection-status${Zn ? " is-done" : ""}`, children: C ?? jl })
        ] })
      ] })
    ] }),
    /* @__PURE__ */ h.jsxs("div", { className: "collection-panel-body", children: [
      Q && /* @__PURE__ */ h.jsx("p", { className: "focus-note", children: "Google/Apple 可能要求额外安全验证；如系统凭据不可用，请使用页面提供的其它方式或 LinkedIn 邮箱密码。应用不会代替你点击或输入验证码。" }),
      /* @__PURE__ */ h.jsxs("form", { className: "collection-card task-card collection-form", onSubmit: di, "aria-label": "采集条件", children: [
        /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
          /* @__PURE__ */ h.jsx(Xm, { size: 16 }),
          /* @__PURE__ */ h.jsx("span", { children: "采集条件" })
        ] }),
        !E && /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
          "关键词 *",
          /* @__PURE__ */ h.jsx("input", { "aria-label": "关键词", value: _, onChange: (H) => q(H.target.value), placeholder: "例如：工业自动化" })
        ] }),
        !E && /* @__PURE__ */ h.jsxs("div", { className: "collection-field-row", children: [
          /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
            "职位",
            /* @__PURE__ */ h.jsx("input", { "aria-label": "职位", value: M, onChange: (H) => W(H.target.value) })
          ] }),
          /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
            "地区",
            /* @__PURE__ */ h.jsx("input", { "aria-label": "地区", value: d, onChange: (H) => N(H.target.value) })
          ] })
        ] }),
        E && /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
          "关键词（可选）",
          /* @__PURE__ */ h.jsx("input", { "aria-label": "关键词", value: _, onChange: (H) => q(H.target.value), placeholder: "留空则采集当前页面已经搜好的结果" })
        ] }),
        E && /* @__PURE__ */ h.jsx("p", { className: "readonly-note", children: "填了关键词，点开始会自动帮你跳转到领英搜索结果页再采集；留空则维持现状，采集你已经在右侧页面搜过的结果。职位、地区暂不支持，可以写进关键词里。" }),
        /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
          "目标数量",
          /* @__PURE__ */ h.jsx("select", { "aria-label": "目标数量", value: O, onChange: (H) => R(H.target.value), children: (E ? sv : ov).map((H) => /* @__PURE__ */ h.jsxs("option", { value: H, children: [
            H,
            " 位"
          ] }, H)) })
        ] }),
        !E && /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
          "动态读取上限",
          /* @__PURE__ */ h.jsxs("select", { "aria-label": "动态读取上限", value: V, onChange: (H) => k(H.target.value), children: [
            /* @__PURE__ */ h.jsx("option", { value: "0", children: "0 条" }),
            /* @__PURE__ */ h.jsx("option", { value: "3", children: "3 条" }),
            /* @__PURE__ */ h.jsx("option", { value: "5", children: "5 条" })
          ] })
        ] }),
        E ? /* @__PURE__ */ h.jsxs("fieldset", { className: "scope-fieldset", children: [
          /* @__PURE__ */ h.jsx("legend", { children: "采集内容" }),
          /* @__PURE__ */ h.jsx("p", { className: "scope-full-note", children: "全量采集：基础资料、经历、简介、教育、技能、联系方式（仅页面明确展示的）、近期动态、关注者数、头像，以及页面上出现的其余全部公开模块。读不到的字段如实留空，不猜测。" })
        ] }) : /* @__PURE__ */ h.jsxs("fieldset", { className: "scope-fieldset", children: [
          /* @__PURE__ */ h.jsx("legend", { children: "采集内容" }),
          fv.map(([H, Ve]) => /* @__PURE__ */ h.jsxs("label", { children: [
            /* @__PURE__ */ h.jsx(
              "input",
              {
                type: "checkbox",
                checked: al.includes(H),
                onChange: (Kn) => Zl((Ke) => Kn.target.checked ? [...Ke, H] : Ke.filter((Pa) => Pa !== H))
              }
            ),
            Ve
          ] }, H))
        ] }),
        /* @__PURE__ */ h.jsx("button", { className: "start-collection-button", type: "submit", disabled: !qt.start || cl, children: "开始采集" }),
        !hl && !S && /* @__PURE__ */ h.jsx("p", { className: "readonly-note", children: rl })
      ] }),
      /* @__PURE__ */ h.jsxs("section", { className: "collection-card account-card", "aria-labelledby": "account-title", children: [
        /* @__PURE__ */ h.jsx(vv, { account: bl, avatarSrc: L }),
        /* @__PURE__ */ h.jsxs("div", { className: "account-copy", children: [
          /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
            /* @__PURE__ */ h.jsx(Jd, { size: 15 }),
            /* @__PURE__ */ h.jsx("span", { children: "当前登录账号" })
          ] }),
          Vn ? /* @__PURE__ */ h.jsxs(h.Fragment, { children: [
            /* @__PURE__ */ h.jsx("h2", { id: "account-title", children: "账号资料暂时读不到" }),
            /* @__PURE__ */ h.jsx("p", { children: "这个页面的导航里没有指向你本人主页的链接，暂时解析不出姓名与头像；不影响下方的采集功能。" }),
            /* @__PURE__ */ h.jsx("p", { children: "打开你自己的 LinkedIn 主页可以让这里补上资料。" })
          ] }) : /* @__PURE__ */ h.jsxs(h.Fragment, { children: [
            /* @__PURE__ */ h.jsx("h2", { id: "account-title", children: Qe }),
            /* @__PURE__ */ h.jsx("p", { children: Xe }),
            bl.company && /* @__PURE__ */ h.jsx("p", { children: bl.company }),
            bl.location && /* @__PURE__ */ h.jsx("p", { children: bl.location }),
            bl.observedAt && /* @__PURE__ */ h.jsxs("time", { className: "account-observed", dateTime: bl.observedAt, children: [
              "观察于 ",
              gv(bl.observedAt)
            ] })
          ] })
        ] }),
        /* @__PURE__ */ h.jsx("span", { className: "browser-state", children: $d(Yl.status) ?? "等待登录" }),
        Fl && /* @__PURE__ */ h.jsxs("span", { className: "human-alert", children: [
          /* @__PURE__ */ h.jsx(Wm, { size: 13 }),
          "请人工处理"
        ] })
      ] }),
      /* @__PURE__ */ h.jsxs("section", { className: "collection-card task-status-card", "aria-labelledby": "status-title", children: [
        /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
          /* @__PURE__ */ h.jsx(fi, { size: 15 }),
          /* @__PURE__ */ h.jsx("span", { children: "任务状态" })
        ] }),
        /* @__PURE__ */ h.jsx("h2", { id: "status-title", children: Al.contactName }),
        /* @__PURE__ */ h.jsxs("p", { className: "current-action", children: [
          Ql,
          " · ",
          Hl
        ] }),
        Zn ? /* @__PURE__ */ h.jsxs("p", { className: "safe-next-step", children: [
          "已结束：",
          oi(Pl.completed),
          " 已完成 / ",
          oi(Pl.failed),
          " 失败，可在下方查看结果"
        ] }) : /* @__PURE__ */ h.jsxs("p", { className: "safe-next-step", children: [
          "下一步：",
          Al.nextStepLabel
        ] }),
        Cl && /* @__PURE__ */ h.jsxs("p", { className: "round-search-label", children: [
          "本轮搜索条件：",
          Cl
        ] }),
        /* @__PURE__ */ h.jsx("progress", { max: 100, value: Ia, "aria-label": "采集进度" }),
        /* @__PURE__ */ h.jsxs("div", { className: "progress-meta", children: [
          /* @__PURE__ */ h.jsxs("span", { children: [
            Fa,
            " / ",
            Da,
            " 位",
            Mt > 0 ? ` · 另有 ${Mt} 次失败` : ""
          ] }),
          /* @__PURE__ */ h.jsxs("span", { children: [
            Ia,
            "%"
          ] })
        ] }),
        /* @__PURE__ */ h.jsxs("div", { className: "summary-grid", "aria-label": "采集统计", children: [
          /* @__PURE__ */ h.jsxs("div", { children: [
            /* @__PURE__ */ h.jsx("strong", { children: Fa }),
            /* @__PURE__ */ h.jsx("span", { children: "已完成" })
          ] }),
          /* @__PURE__ */ h.jsxs("div", { children: [
            /* @__PURE__ */ h.jsx("strong", { children: Mt }),
            /* @__PURE__ */ h.jsx("span", { children: "失败" })
          ] }),
          /* @__PURE__ */ h.jsxs("div", { children: [
            /* @__PURE__ */ h.jsx("strong", { children: Xl.needsHuman }),
            /* @__PURE__ */ h.jsx("span", { children: "人工处理" })
          ] })
        ] }),
        Al.blockedReason && /* @__PURE__ */ h.jsx("p", { className: "blocked-reason", children: Al.blockedReason })
      ] }),
      /* @__PURE__ */ h.jsxs("section", { className: "collection-card fields-card", "aria-labelledby": "field-title", children: [
        /* @__PURE__ */ h.jsxs("div", { className: "section-heading compact", children: [
          /* @__PURE__ */ h.jsxs("div", { children: [
            /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
              /* @__PURE__ */ h.jsx(fi, { size: 15 }),
              /* @__PURE__ */ h.jsx("span", { children: "资料字段" })
            ] }),
            /* @__PURE__ */ h.jsx("h2", { id: "field-title", children: "字段与证据" })
          ] }),
          /* @__PURE__ */ h.jsx("span", { className: "field-note", children: "「尚未获取」不代表信息不存在，只是还没读到" })
        ] }),
        /* @__PURE__ */ h.jsx("div", { className: "field-list", "aria-live": "polite", children: ot.map((H) => /* @__PURE__ */ h.jsxs("article", { className: "field-row", children: [
          /* @__PURE__ */ h.jsxs("div", { className: "field-content", children: [
            /* @__PURE__ */ h.jsx("span", { className: "field-name", children: H.name }),
            /* @__PURE__ */ h.jsx("strong", { className: H.value ? void 0 : "muted", children: H.valueLabel })
          ] }),
          /* @__PURE__ */ h.jsxs("div", { className: "field-meta", children: [
            /* @__PURE__ */ h.jsx("span", { className: "field-status", children: H.status }),
            H.evidence && /* @__PURE__ */ h.jsx("small", { children: H.evidence })
          ] })
        ] }, H.key)) })
      ] }),
      /* @__PURE__ */ h.jsxs("section", { className: "collection-card controls-card", "aria-label": "任务控制", children: [
        /* @__PURE__ */ h.jsx("div", { className: "control-row", children: S ? /* @__PURE__ */ h.jsxs(h.Fragment, { children: [
          /* @__PURE__ */ h.jsx("button", { type: "button", onClick: () => {
            S.onPause();
          }, disabled: !S.canPause || cl, children: "暂停" }),
          /* @__PURE__ */ h.jsx("button", { type: "button", onClick: () => {
            S.onResume();
          }, disabled: !S.canResume || cl, children: "继续" }),
          /* @__PURE__ */ h.jsx("button", { type: "button", className: "danger-control", onClick: () => {
            S.onStop();
          }, disabled: !S.canStop || cl, children: "停止" })
        ] }) : /* @__PURE__ */ h.jsxs(h.Fragment, { children: [
          /* @__PURE__ */ h.jsx("button", { type: "button", onClick: () => {
            Ze("pauseAndTakeOver");
          }, disabled: !qt.pause || cl, children: "暂停并接管" }),
          /* @__PURE__ */ h.jsx("button", { type: "button", onClick: () => {
            Ze("rerunCurrent");
          }, disabled: !qt.rerun || cl, children: "从当前人物重新执行" }),
          /* @__PURE__ */ h.jsx("button", { type: "button", className: "danger-control", onClick: () => {
            Ze("endTask");
          }, disabled: !qt.end || cl, children: "结束任务" })
        ] }) }),
        X === "PAUSED" && !S && /* @__PURE__ */ h.jsx("p", { className: "control-hint", children: "右侧页面已交给你；重新执行会从当前人物的规范主页开始。" }),
        S && X === "PAUSED" && /* @__PURE__ */ h.jsx("p", { className: "control-hint", children: "已在当前动作边界暂停；点「继续」从断点接着采。" })
      ] }),
      S && /* @__PURE__ */ h.jsxs("section", { className: "collection-card log-card", "aria-labelledby": "log-title", children: [
        /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
          /* @__PURE__ */ h.jsx(fi, { size: 15 }),
          /* @__PURE__ */ h.jsx("span", { children: "执行过程" })
        ] }),
        /* @__PURE__ */ h.jsx("h2", { id: "log-title", children: "执行日志" }),
        /* @__PURE__ */ h.jsx("div", { className: "execution-log", "aria-live": "polite", "aria-label": "执行日志列表", children: o.length === 0 ? /* @__PURE__ */ h.jsx("p", { className: "empty-state", children: "开始采集后，每一步都会显示在这里。" }) : o.slice(0, 12).map((H, Ve) => /* @__PURE__ */ h.jsxs("article", { className: "log-row", children: [
          /* @__PURE__ */ h.jsx("span", { className: "log-time", children: pv(H.at) }),
          /* @__PURE__ */ h.jsx("span", { className: "log-note", children: H.note ?? H.step ?? "—" }),
          /* @__PURE__ */ h.jsx("span", { className: "log-status", children: H.status ?? "" })
        ] }, `${H.at}-${Ve}`)) })
      ] }),
      /* @__PURE__ */ h.jsxs("section", { className: "collection-card recent-card", "aria-labelledby": "recent-title", children: [
        /* @__PURE__ */ h.jsxs("div", { className: "section-heading compact", children: [
          /* @__PURE__ */ h.jsxs("div", { children: [
            /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
              /* @__PURE__ */ h.jsx(fi, { size: 15 }),
              /* @__PURE__ */ h.jsx("span", { children: "本次任务" })
            ] }),
            /* @__PURE__ */ h.jsx("h2", { id: "recent-title", children: "最近结果" })
          ] }),
          dl.length > 8 && /* @__PURE__ */ h.jsx("button", { type: "button", className: "view-all-button", onClick: () => Ge((H) => !H), children: Ua ? "收起" : `查看全部（${dl.length}）` })
        ] }),
        /* @__PURE__ */ h.jsx("div", { className: "recent-results", "aria-live": "polite", children: dl.length === 0 ? /* @__PURE__ */ h.jsx("p", { className: "empty-state", children: "完成采集后，结果会显示在这里。" }) : (Ua ? dl : dl.slice(0, 8)).map((H) => /* @__PURE__ */ h.jsxs("article", { className: "result-row", children: [
          /* @__PURE__ */ h.jsxs("div", { children: [
            /* @__PURE__ */ h.jsx("strong", { children: H.name }),
            /* @__PURE__ */ h.jsx("span", { children: H.company })
          ] }),
          /* @__PURE__ */ h.jsx("span", { className: "result-status", children: H.status })
        ] }, H.recordId)) })
      ] })
    ] })
  ] });
}
function vv({ account: f, avatarSrc: p }) {
  const S = f.avatarAvailable ? p(f) : null, [o, C] = tl.useState(!1);
  return tl.useEffect(() => {
    C(!1);
  }, [S]), !S || o ? /* @__PURE__ */ h.jsx("div", { className: "account-avatar-fallback", children: /* @__PURE__ */ h.jsx(Jd, { size: 20 }) }) : /* @__PURE__ */ h.jsx(
    "img",
    {
      className: "account-avatar",
      src: S,
      alt: "当前登录账号头像",
      loading: "eager",
      onError: () => C(!0)
    }
  );
}
function yv({
  bridge: f,
  copy: p,
  onBeginLogin: S,
  onFocusBrowser: o,
  disabled: C = !1,
  unavailableNote: Y,
  eyebrow: Q = "领英 · 系统浏览器",
  headerSlot: el,
  statusLabel: U
}) {
  const T = $d(f.status) ?? "UNPAIRED";
  return /* @__PURE__ */ h.jsxs("aside", { className: "guided-panel", "aria-label": "采集任务面板", children: [
    /* @__PURE__ */ h.jsxs("header", { className: "panel-header collection-header", children: [
      el,
      /* @__PURE__ */ h.jsxs("div", { className: "panel-header-title-row", children: [
        /* @__PURE__ */ h.jsxs("div", { children: [
          /* @__PURE__ */ h.jsx("span", { className: "eyebrow", children: Q }),
          /* @__PURE__ */ h.jsx("h1", { children: "领英采集工作台" })
        ] }),
        /* @__PURE__ */ h.jsx("div", { className: "header-actions", children: /* @__PURE__ */ h.jsx("span", { className: "collection-status", children: U ?? lv(T) }) })
      ] })
    ] }),
    /* @__PURE__ */ h.jsx("div", { className: "collection-panel-body login-assistant-body", children: /* @__PURE__ */ h.jsxs("section", { className: "collection-card task-card login-assistant-card", "aria-labelledby": "browser-login-title", children: [
      /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
        /* @__PURE__ */ h.jsx(Zm, { size: 16 }),
        /* @__PURE__ */ h.jsx("span", { children: "登录助手" })
      ] }),
      /* @__PURE__ */ h.jsx("h2", { id: "browser-login-title", children: p.heading }),
      /* @__PURE__ */ h.jsx("p", { children: p.description }),
      /* @__PURE__ */ h.jsx("ol", { className: "login-steps", children: p.steps.map((Z) => /* @__PURE__ */ h.jsx("li", { children: Z }, Z)) }),
      p.primaryLabel && /* @__PURE__ */ h.jsx("button", { type: "button", className: "start-collection-button", onClick: S, disabled: C, children: p.primaryLabel }),
      p.secondaryLabel && /* @__PURE__ */ h.jsx("button", { type: "button", className: "secondary-browser-button", onClick: o, disabled: C, children: p.secondaryLabel }),
      Y && /* @__PURE__ */ h.jsx("p", { className: "readonly-note", children: Y })
    ] }) })
  ] });
}
function pv(f) {
  const p = new Date(f);
  if (Number.isNaN(p.getTime())) return "--:--:--";
  const S = (o) => String(o).padStart(2, "0");
  return `${S(p.getHours())}:${S(p.getMinutes())}:${S(p.getSeconds())}`;
}
function $d(f) {
  return typeof f == "string" && f.trim() !== "" ? f : null;
}
function oi(f) {
  return typeof f == "number" && Number.isFinite(f) && f >= 0 ? f : 0;
}
function gv(f) {
  const p = new Date(f);
  if (Number.isNaN(p.getTime())) return "时间未知";
  const S = (o) => String(o).padStart(2, "0");
  return `${S(p.getMonth() + 1)}/${S(p.getDate())} ${S(p.getHours())}:${S(p.getMinutes())}`;
}
const Hf = {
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
function bv(f = globalThis) {
  const p = f.chrome?.runtime;
  return !p || typeof p.sendMessage != "function" ? null : (S) => p.sendMessage(S);
}
function Sv(f) {
  if (!Ye(f)) return Hf;
  const p = Ye(f.counts) ? f.counts : {}, S = typeof f.status == "string" ? f.status : "IDLE";
  return {
    status: ["IDLE", "RUNNING", "PAUSED", "BLOCKED", "COMPLETED", "STOPPED"].includes(S) ? S : "IDLE",
    currentStep: Wl(f.currentStep),
    currentStepLabel: Wl(f.currentStepLabel),
    currentProfileUrl: Wl(f.currentProfileUrl),
    counts: {
      target: qe(p.target),
      completed: qe(p.completed),
      failed: qe(p.failed),
      blocked: qe(p.blocked)
    },
    blockedReason: Wl(f.blockedReason),
    blockedLabel: Wl(f.blockedLabel),
    notice: Wl(f.notice),
    quota: {
      used: qe(Ye(f.quota) ? f.quota.used : 0),
      limit: qe(Ye(f.quota) ? f.quota.limit : 0)
    },
    records: (Array.isArray(f.records) ? f.records : []).filter(Ye).map((o) => ({
      profileUrl: Wl(o.profileUrl) ?? "",
      fullName: Wl(o.fullName),
      headline: Wl(o.headline),
      currentTitle: Wl(o.currentTitle),
      currentCompany: Wl(o.currentCompany),
      location: Wl(o.location),
      presentConfirmed: o.presentConfirmed === !0,
      collectedAt: Wl(o.collectedAt)
    })),
    log: (Array.isArray(f.log) ? f.log : []).filter(Ye).map((o) => ({
      at: Wl(o.at) ?? "",
      step: Wl(o.step),
      status: Wl(o.status),
      note: Wl(o.note)
    }))
  };
}
function Ev(f) {
  const p = async (S) => {
    try {
      return Sv(await f(S));
    } catch {
      return Hf;
    }
  };
  return {
    getState: () => p({ type: "AIVOYA_GET_STATE" }),
    start: (S, o) => p({ type: "AIVOYA_TASK_START", input: { targetCount: S, ...o ? { keyword: o } : {} } }),
    pause: () => p({ type: "AIVOYA_TASK_PAUSE" }),
    resume: () => p({ type: "AIVOYA_TASK_RESUME" }),
    stop: () => p({ type: "AIVOYA_TASK_STOP" })
  };
}
function xv(f, p = 1e3) {
  const [S, o] = tl.useState(Hf), C = tl.useRef(!0), Y = tl.useCallback((Q) => {
    C.current && o(Q);
  }, []);
  return tl.useEffect(() => {
    if (C.current = !0, !f) return () => {
      C.current = !1;
    };
    f.getState().then(Y);
    const Q = setInterval(() => {
      f.getState().then(Y);
    }, p);
    return () => {
      C.current = !1, clearInterval(Q);
    };
  }, [f, p, Y]), { state: S, apply: Y };
}
const Av = {
  IDLE: "等待开始",
  RUNNING: "正在采集",
  PAUSED: "已暂停",
  BLOCKED: "需要人工处理",
  COMPLETED: "已完成",
  STOPPED: "已停止"
};
function Tv(f) {
  return Av[f] ?? f;
}
function zv(f) {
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
    currentContact: f.currentProfileUrl ? { fullName: Nv(f) ?? f.currentProfileUrl } : null,
    currentRecord: f.records.length > 0 ? _v(f.records[0]) : null,
    recentResults: f.records.map(Ov),
    // COMPLETED/STOPPED（面板侧显示为 CANCELLED）不能落回 'START'：那会让已经跑完的
    // 任务重新显示「下一步：填写条件并开始」，和进度条 100%、计数已完成互相矛盾。
    // RESULTS_CONTEXT 是 view-model.ts 里已有的「查看采集结果」文案，直接复用。
    safeNextStep: f.status === "BLOCKED" ? "USER_REVIEW" : f.status === "RUNNING" ? "CONTINUE" : f.status === "COMPLETED" || f.status === "STOPPED" ? "RESULTS_CONTEXT" : "START"
  };
}
function Nv(f) {
  return f.records.find((S) => S.profileUrl === f.currentProfileUrl)?.fullName ?? null;
}
function _v(f) {
  return {
    fullName: f.fullName ?? null,
    title: f.currentTitle ?? null,
    companyName: f.currentCompany ?? null,
    linkedinUrl: f.profileUrl,
    sourceUrl: f.profileUrl,
    collectedAt: f.collectedAt ?? null
  };
}
function Ov(f) {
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
function Ye(f) {
  return f !== null && typeof f == "object" && !Array.isArray(f);
}
function Wl(f) {
  return typeof f == "string" && f.trim() !== "" ? f : null;
}
function qe(f) {
  return typeof f == "number" && Number.isFinite(f) && f >= 0 ? f : 0;
}
const Rf = "aivoyaDetailPanelCollapsed";
function Fd(f) {
  return f.chrome?.storage?.local ?? null;
}
let Id = !1;
async function Uv(f = globalThis) {
  const p = Fd(f);
  if (!p) return Id;
  try {
    const o = (await p.get(Rf))?.[Rf];
    return typeof o == "boolean" ? o : !1;
  } catch {
    return !1;
  }
}
async function Dv(f, p = globalThis) {
  const S = Fd(p);
  if (!S) {
    Id = f;
    return;
  }
  try {
    await S.set({ [Rf]: f });
  } catch {
  }
}
const Cf = "aivoyaLayoutMode", ri = "OVERLAY", Mv = {
  // 点扩展图标不再默认打开这个方向（见 service-worker.js 的 handleActionClick），
  // 保留选项供铭哥按需手动切换，但标注不推荐——需要时改用浏览器自己的侧边栏图标打开。
  SIDE_PANEL: "方向一 · 浏览器原生侧边栏（不推荐）",
  OVERLAY: "方向二 · 悬浮层（不推页面）",
  FORCE_CSS: "方向三 · 推页面 + 强改 CSS（脆弱）",
  POPUP: "方向四 · 独立弹窗（可拖动缩放，不遮挡）"
}, Rv = ["SIDE_PANEL", "OVERLAY", "FORCE_CSS", "POPUP"];
function Cv(f) {
  return typeof f == "string" && Rv.includes(f);
}
function Pd(f) {
  return f.chrome?.storage?.local ?? null;
}
let l0 = ri;
async function t0(f = globalThis) {
  const p = Pd(f);
  if (!p) return l0;
  try {
    const o = (await p.get(Cf))?.[Cf];
    return Cv(o) ? o : ri;
  } catch {
    return ri;
  }
}
async function a0(f, p = globalThis) {
  const S = Pd(p);
  if (!S) {
    l0 = f;
    return;
  }
  try {
    await S.set({ [Cf]: f });
  } catch {
  }
}
const jv = {
  AUTHENTICATED: "已登录",
  LOGIN_REQUIRED: "等待登录",
  SECURITY_CHECK: "等待你完成安全验证",
  UNKNOWN: kd
}, Hv = {
  AUTHENTICATED: "AUTHENTICATED",
  LOGIN_REQUIRED: "WAITING_FOR_LOGIN",
  SECURITY_CHECK: "SECURITY_CHECK",
  UNKNOWN: "UNKNOWN"
};
function Lv(f = globalThis) {
  const p = f.AivoyaAuthState;
  if (!p || typeof p.observe != "function") return { status: "UNKNOWN", profileUrl: null };
  try {
    return p.observe(f.document, f.location.href, null);
  } catch {
    return { status: "UNKNOWN", profileUrl: null };
  }
}
function Bv(f, p) {
  const o = f.status === "AUTHENTICATED" && f.account ? f.account : null;
  return {
    runtime: {
      schemaVersion: 3,
      updatedAt: p,
      executionMode: "BROWSER_BRIDGE",
      browser: {
        status: jv[f.status],
        currentUrl: f.profileUrl,
        needsHuman: f.status === "SECURITY_CHECK"
      },
      account: o ? {
        fullName: Wa(o.fullName),
        headline: Wa(o.headline),
        title: Wa(o.title),
        companyName: Wa(o.companyName),
        location: Wa(o.location),
        profileUrl: f.profileUrl,
        sourceUrl: f.profileUrl,
        observedAt: p,
        avatarUrl: Wa(o.avatarUrl),
        avatarAvailable: Wa(o.avatarUrl) !== null,
        avatarContentType: null
      } : null,
      browserBridge: {
        status: Hv[f.status],
        paired: !0,
        profileUrl: f.profileUrl,
        observedAt: p,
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
function Wa(f) {
  return typeof f == "string" && f.trim() !== "" ? f.trim() : null;
}
const Yv = 3e3, Kd = {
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
}, qv = {
  LOGIN_REQUIRED: "等待你登录",
  SECURITY_CHECK: "等待你完成安全验证",
  UNKNOWN: "页面状态待确认"
};
function Gv(f = window) {
  try {
    const p = new URL(f.location.href);
    if (!/^\/search\/results\/people\/?/u.test(p.pathname)) return null;
    const S = [], o = p.searchParams.get("keywords");
    o && S.push(`关键词「${o}」`);
    const C = p.searchParams.get("title");
    C && S.push(`职位「${C}」`);
    const Y = p.searchParams.get("geoUrn") ?? p.searchParams.get("location");
    return Y && S.push(`地区「${Y}」`), S.length > 0 ? S.join(" · ") : "当前候选列表页（未识别到具体关键词）";
  } catch {
    return null;
  }
}
function Xv({
  onDetailCollapsedChange: f,
  observe: p = Lv,
  observeAsync: S,
  recheckIntervalMs: o = Yv,
  collector: C,
  pollIntervalMs: Y = 1e3,
  layoutMode: Q,
  onLayoutModeChange: el,
  detailCollapsed: U,
  forceDetailCollapsed: T = !1
}) {
  const [Z, L] = tl.useState(() => S ? { status: "UNKNOWN", profileUrl: null } : p()), [rl, Bl] = tl.useState(() => (/* @__PURE__ */ new Date()).toISOString()), [Cl, Al] = tl.useState(null), [bl, Yl] = tl.useState(ri), Pl = Q ?? bl, [Ol, Xl] = tl.useState(!1), dl = T || (U ?? Ol);
  tl.useEffect(() => {
    if (Q !== void 0) return;
    let M = !0;
    return t0().then((W) => {
      M && Yl(W);
    }), () => {
      M = !1;
    };
  }, [Q]), tl.useEffect(() => {
    if (U !== void 0) return;
    let M = !0;
    return Uv().then((W) => {
      M && Xl(W);
    }), () => {
      M = !1;
    };
  }, [U]);
  const X = tl.useCallback((M) => {
    if (el) {
      el(M);
      return;
    }
    Yl(M), a0(M);
  }, [el]), jl = tl.useCallback(() => {
    const M = !dl;
    f?.(M), U === void 0 && (Xl(M), Dv(M));
  }, [dl, f, U]), Hl = tl.useCallback(() => {
    if (S) {
      S().then((M) => {
        L(M), Bl((/* @__PURE__ */ new Date()).toISOString());
      });
      return;
    }
    L(p()), Bl((/* @__PURE__ */ new Date()).toISOString());
  }, [p, S]);
  tl.useEffect(() => {
    Hl();
  }, [Hl]), tl.useEffect(() => {
    const M = window.setInterval(Hl, o);
    return () => window.clearInterval(M);
  }, [Hl, o]), tl.useEffect(() => {
    const M = () => Hl();
    return window.addEventListener("aivoya:route-change", M), () => window.removeEventListener("aivoya:route-change", M);
  }, [Hl]);
  const Ql = tl.useMemo(() => {
    if (C !== void 0) return C;
    const M = bv();
    return M ? Ev(M) : null;
  }, [C]), { state: hl, apply: gl } = xv(Ql, Y), $l = tl.useMemo(() => Ql ? {
    canStart: hl.status !== "RUNNING" && hl.status !== "PAUSED",
    canPause: hl.status === "RUNNING",
    canResume: hl.status === "PAUSED",
    canStop: hl.status === "RUNNING" || hl.status === "PAUSED",
    onStart: (M, W) => {
      const d = W.trim();
      return Al(d ? `关键词「${d}」（自动搜索）` : Gv()), Ql.start(M, d).then(gl);
    },
    onPause: () => Ql.pause().then(gl),
    onResume: () => Ql.resume().then(gl),
    onStop: () => Ql.stop().then(gl)
  } : null, [Ql, hl.status, gl]), at = Bv(Z, rl), Fl = {
    ...at.runtime,
    ...zv(hl)
  }, E = { ...at, runtime: Fl }, _ = Wd(Fl, { hasController: !1 }), q = /* @__PURE__ */ h.jsxs("div", { className: "panel-brand", children: [
    /* @__PURE__ */ h.jsx("span", { className: "panel-brand-mark", "aria-hidden": "true", children: "A" }),
    /* @__PURE__ */ h.jsx("span", { className: "panel-brand-name", children: "Aivoya" }),
    /* @__PURE__ */ h.jsxs("label", { className: "layout-mode-picker", children: [
      /* @__PURE__ */ h.jsx("span", { className: "sr-only", children: "布局方案" }),
      /* @__PURE__ */ h.jsx(
        "select",
        {
          "aria-label": "布局方案",
          value: Pl,
          onChange: (M) => X(M.target.value),
          children: Object.entries(Mv).map(([M, W]) => /* @__PURE__ */ h.jsx("option", { value: M, children: W }, M))
        }
      )
    ] }),
    /* @__PURE__ */ h.jsx(
      "button",
      {
        type: "button",
        className: "panel-collapse-button",
        onClick: jl,
        title: "折叠详情面板",
        "aria-label": "折叠详情面板",
        "aria-expanded": !dl,
        children: /* @__PURE__ */ h.jsx(Km, { size: 14 })
      }
    )
  ] });
  return /* @__PURE__ */ h.jsxs("div", { className: "panel-shell", children: [
    dl && /* @__PURE__ */ h.jsxs(
      "button",
      {
        type: "button",
        className: "panel-handle",
        onClick: jl,
        title: "展开详情面板",
        "aria-label": "展开详情面板",
        children: [
          /* @__PURE__ */ h.jsx(Jm, { size: 18 }),
          /* @__PURE__ */ h.jsxs("span", { className: "panel-handle-label", "aria-hidden": "true", children: [
            "展",
            /* @__PURE__ */ h.jsx("br", {}),
            "开"
          ] })
        ]
      }
    ),
    /* @__PURE__ */ h.jsx("div", { className: `panel-detail${dl ? " is-collapsed" : ""}`, "aria-hidden": dl, inert: dl, children: Z.status === "AUTHENTICATED" ? /* @__PURE__ */ h.jsx(
      mv,
      {
        state: E,
        view: _,
        controller: null,
        liveControls: $l,
        liveLog: hl.log,
        statusLabelOverride: Ql ? Tv(hl.status) : null,
        eyebrow: "领英 · 浏览器扩展",
        headerSlot: q,
        showFocusControls: !1,
        roundSearchLabel: Cl,
        readonlyNote: "采集控制器尚未接入；当前面板只读取本页公开信息，不执行任何操作。",
        avatarSrc: (M) => M.avatarUrl
      }
    ) : /* @__PURE__ */ h.jsx(
      yv,
      {
        bridge: _.bridge,
        copy: Kd[Z.status] ?? Kd.UNKNOWN,
        statusLabel: qv[Z.status],
        eyebrow: "领英 · 浏览器扩展",
        headerSlot: q,
        unavailableNote: "扩展不会代替你输入账号、点击登录或处理验证码。"
      }
    ) })
  ] });
}
const Qv = ':host{--background: 40 23% 94%;--foreground: 0 0% 9%;--primary: 205 90% 40%;--secondary: 40 23% 94%;--muted-foreground: 0 0% 40%;--border: 0 0% 0%;--ring: 205 90% 40%;--radius: .5rem;--sand-50: #f4f2ee;--sand-100: rgba(0, 0, 0, .06);--sand-200: rgba(0, 0, 0, .08);--sand-300: rgba(0, 0, 0, .15);--sand-600: rgba(0, 0, 0, .6);--sand-700: rgba(0, 0, 0, .75);--sand-800: rgba(0, 0, 0, .9);--pine-950: #004182;--pine-900: #004182;--pine-800: rgba(0, 0, 0, .9);--pine-700: #0a66c2;--pine-600: #0a66c2;--pine-100: #e5f0fb;--pine-50: #f0f7fd;--amber-500: #d98e2b;--amber-100: #fff4df;--amber-700: #79500f;--red-100: #fbefed;--red-700: #8b2f28;--font-display: -apple-system, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;--font-sans: -apple-system, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;--font-mono: "IBM Plex Mono", ui-monospace, monospace;all:initial;display:block;font-family:var(--font-sans);font-size:14px;line-height:normal;color:var(--sand-800);text-align:left;direction:ltr}*,*:before,*:after{box-sizing:border-box}button,input,select,textarea{font:inherit;color:inherit;margin:0}button{cursor:pointer}button:disabled{cursor:default}button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid rgba(217,142,43,.6);outline-offset:2px}h1,h2,p,ol,ul{margin:0}img{max-width:100%}.panel-shell{display:flex;flex-direction:row;width:100%;height:100%;overflow:hidden;background:var(--sand-50)}.panel-handle{flex:0 0 auto;align-self:center;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;width:26px;height:68px;min-height:64px;margin:0 auto;padding:0;border:1px solid var(--sand-200);border-radius:10px;color:var(--pine-700);background:#fff;box-shadow:0 1px 4px #0000001f}.panel-handle:hover{color:var(--pine-950);background:var(--pine-50);box-shadow:0 2px 7px #0000002e}.panel-handle-label{margin-top:1px;color:var(--pine-700);font:600 9px/1.25 var(--font-mono);letter-spacing:.01em;text-align:center}.panel-handle:hover .panel-handle-label{color:var(--pine-950)}.panel-detail{flex:1 1 auto;min-width:0;overflow:hidden;transition:flex-basis .15s ease,opacity .15s ease}.panel-detail.is-collapsed{flex:0 0 0;width:0;opacity:0;pointer-events:none}.guided-panel{display:grid;grid-template-rows:auto minmax(0,1fr);min-width:0;height:100%;background:transparent}.panel-header{display:flex;flex-direction:column;gap:10px;padding:16px 24px;border-bottom:1px solid var(--sand-200)}.panel-header-title-row{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;min-width:0}.panel-header-title-row>div{min-width:0;overflow:hidden}.eyebrow{display:block;overflow:hidden;color:var(--sand-600);font:600 10px var(--font-mono);letter-spacing:.12em;text-overflow:ellipsis;white-space:nowrap}.panel-header h1{margin-top:5px;overflow:hidden;color:var(--sand-800);font:700 20px var(--font-display);letter-spacing:-.01em;text-overflow:ellipsis;white-space:nowrap}.collection-status{flex:0 0 auto;padding:4px 10px;border:1px solid var(--sand-200);border-radius:999px;color:var(--pine-700);background:var(--pine-50);font-size:11px;white-space:nowrap;cursor:default}.collection-status.is-done{color:var(--pine-950);background:var(--pine-100);border-color:var(--pine-600);font-weight:650}.header-actions{display:flex;align-items:center;gap:7px}.focus-login,.focus-exit{padding:5px 8px;border:1px solid var(--pine-700);border-radius:999px;color:var(--pine-700);background:#fff;font-size:10px;font-weight:650;white-space:nowrap}.focus-login:hover,.focus-exit:hover{background:#0a66c214}.focus-exit{color:var(--red-700);border-color:var(--red-700)}.focus-exit:hover{background:var(--red-100)}.panel-brand{display:flex;align-items:center;gap:8px;width:100%}.panel-brand-mark{flex:0 0 auto;display:grid;place-items:center;width:26px;height:26px;border-radius:8px;color:var(--pine-950);background:var(--amber-500);font:800 13px var(--font-display)}.panel-brand-name{flex:0 0 auto;color:var(--pine-700);font:700 12px var(--font-display);letter-spacing:.02em}.layout-mode-picker{flex:1 1 auto;min-width:0;margin-left:auto}.layout-mode-picker select{width:100%;height:26px;padding:0 6px;border:1px solid var(--sand-300);border-radius:7px;color:var(--sand-700);background:var(--sand-50);font-size:10px}.panel-collapse-button{flex:0 0 auto;display:grid;place-items:center;width:26px;height:26px;border:1px solid var(--sand-300);border-radius:7px;color:var(--pine-700);background:#fff}.panel-collapse-button:hover{background:var(--pine-50)}.collection-panel-body{min-height:0;overflow:auto;padding:22px 24px 24px}.collection-card{margin-bottom:8px;border:1px solid var(--sand-200);border-radius:8px;background:#fff}.collection-card:last-child{margin-bottom:0}.collection-card-heading{display:flex;align-items:center;gap:7px;color:var(--pine-700);font-size:11px;font-weight:650;letter-spacing:.02em}.task-card{padding:16px}.task-card h2,.account-card h2,.recent-card h2{margin-top:7px;color:var(--sand-800);font:650 16px var(--font-display)}.task-card p{margin-top:5px;color:var(--sand-600);font-size:12px}progress{width:100%;height:6px;margin:14px 0 7px;border:0;border-radius:99px;overflow:hidden;background:var(--sand-200);-moz-appearance:none;appearance:none;-webkit-appearance:none}progress::-webkit-progress-bar{background:var(--sand-200)}progress::-webkit-progress-value{border-radius:99px;background:var(--pine-600)}.progress-meta{display:flex;justify-content:space-between;color:var(--sand-600);font:11px var(--font-mono)}.summary-grid{display:grid;grid-template-columns:repeat(3,1fr);margin-top:13px;border-top:1px solid var(--sand-200)}.summary-grid div{display:flex;flex-direction:column;gap:3px;padding:10px 8px 0}.summary-grid div:first-child{padding-left:0}.summary-grid div:last-child{padding-right:0}.summary-grid div+div{border-left:1px solid var(--sand-200)}.summary-grid strong{color:var(--pine-800);font:700 18px var(--font-display)}.summary-grid span{color:var(--sand-600);font-size:10px}.account-card{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr);gap:11px;align-items:start;padding:14px 15px}.account-avatar-fallback{display:grid;place-items:center;width:42px;height:42px;border:1px solid var(--pine-100);border-radius:10px;color:var(--pine-600);background:var(--pine-50)}.account-avatar{display:block;width:42px;height:42px;border:1px solid var(--sand-200);border-radius:10px;-o-object-fit:cover;object-fit:cover;background:var(--sand-100)}.account-copy{min-width:0;padding-right:50px}.account-copy h2{margin-top:5px;font-size:14px}.account-copy p{margin-top:3px;overflow:hidden;color:var(--sand-600);font-size:11px;line-height:1.45;text-overflow:ellipsis;white-space:nowrap}.account-observed{display:block;margin-top:5px;color:#00000073;font-size:10px}.browser-state{position:absolute;top:13px;right:13px;padding:3px 8px;border:1px solid var(--sand-200);border-radius:999px;color:var(--sand-600);background:var(--sand-100);font-size:10px;white-space:nowrap}.human-alert{position:absolute;right:13px;bottom:11px;display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border:1px solid #ecd3a8;border-radius:999px;color:var(--amber-700);background:var(--amber-100);font-size:10px}.fields-card{overflow:hidden}.section-heading.compact{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:14px 15px 12px}.section-heading h2{margin-top:5px;color:var(--sand-800);font:650 15px var(--font-display)}.field-note{color:var(--sand-600);font-size:10px;white-space:nowrap}.field-list,.recent-results{border-top:1px solid var(--sand-200)}.field-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;padding:10px 15px;border-bottom:1px solid var(--sand-100)}.field-row:last-child{border-bottom:0}.field-content{min-width:0}.field-name{display:block;margin-bottom:3px;color:var(--sand-600);font-size:10px}.field-content strong{display:block;overflow:hidden;color:var(--sand-800);font-size:12px;font-weight:600;text-overflow:ellipsis;white-space:nowrap}.field-content strong.muted{color:#00000059;font-weight:500}.field-meta{display:flex;flex-direction:column;align-items:flex-end;gap:4px}.field-meta small{max-width:110px;overflow:hidden;color:var(--sand-600);font-size:9px;text-overflow:ellipsis;white-space:nowrap}.field-status,.result-status{display:inline-flex;align-items:center;min-height:21px;padding:3px 7px;border:1px solid var(--sand-200);border-radius:999px;color:var(--sand-600);background:var(--sand-50);font-size:10px;white-space:nowrap}.recent-card{overflow:hidden}.view-all-button{padding:4px 9px;border:1px solid var(--pine-700);border-radius:999px;color:var(--pine-700);background:#fff;font-size:10px;font-weight:650;white-space:nowrap}.view-all-button:hover{background:#0a66c214}.empty-state{padding:18px 15px;color:var(--sand-600);font-size:11px;line-height:1.65}.result-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 15px;border-bottom:1px solid var(--sand-100)}.result-row:last-child{border-bottom:0}.result-row div{min-width:0}.result-row strong,.result-row span{display:block}.result-row strong{overflow:hidden;font-size:12px;text-overflow:ellipsis;white-space:nowrap}.result-row div span{margin-top:3px;color:var(--sand-600);font-size:10px}.collection-form{display:grid;gap:11px}.collection-field{display:grid;gap:6px;color:var(--sand-700);font-size:11px;font-weight:650}.collection-field input,.collection-field select{width:100%;height:34px;padding:0 9px;border:1px solid var(--sand-300);border-radius:8px;color:var(--sand-800);background:var(--sand-50);font-size:12px;font-weight:400}.collection-field input:focus,.collection-field select:focus{border-color:var(--pine-600);outline:2px solid rgba(10,102,194,.15)}.collection-field-row{display:grid;grid-template-columns:1fr 1fr;gap:9px}.scope-fieldset{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin:0;padding:9px;border:1px solid var(--sand-200);border-radius:8px;color:var(--sand-700);font-size:11px}.scope-fieldset legend{padding:0 4px;color:var(--sand-600);font-size:10px}.scope-fieldset label{display:flex;align-items:center;gap:5px}.scope-fieldset input{accent-color:var(--pine-600)}.scope-fieldset label.scope-option-disabled{color:var(--sand-600)}.scope-full-note{grid-column:1 / -1;margin:0;color:var(--sand-700);font-size:11px;font-weight:400;line-height:1.6}.scope-option-badge{padding:1px 5px;border-radius:999px;color:var(--amber-700);background:var(--amber-100);font-size:9px;font-weight:650;white-space:nowrap}.round-search-label{margin-top:6px;color:var(--sand-600);font-size:10px;line-height:1.5}.start-collection-button{min-height:36px;border:0;border-radius:999px;color:#fff;background:var(--pine-600);font-size:13px;font-weight:600}.start-collection-button:hover:not(:disabled){background:#004182}.start-collection-button:disabled{opacity:.45}.readonly-note,.control-hint{color:var(--sand-600);font-size:10px;line-height:1.5}.focus-note{margin-bottom:12px;padding:10px 11px;border:1px solid var(--sand-200);border-radius:8px;color:var(--sand-600);background:var(--amber-100);font-size:10px;line-height:1.55}.task-status-card{padding:15px}.task-status-card h2{margin-top:7px;color:var(--sand-800);font:650 16px var(--font-display)}.current-action{margin-top:5px;color:var(--pine-700);font-size:11px}.safe-next-step{margin-top:5px;color:var(--sand-600);font-size:10px}.blocked-reason{margin-top:10px;padding:8px 9px;border-radius:8px;color:var(--red-700);background:var(--red-100);font-size:11px;line-height:1.5}.controls-card{padding:12px 15px}.control-row{display:grid;gap:7px}.control-row button{min-height:31px;padding:5px 9px;border:1px solid var(--pine-700);border-radius:999px;color:var(--pine-700);background:#fff;font-size:11px;font-weight:650}.control-row button:hover:not(:disabled){background:#0a66c214}.control-row button:disabled{opacity:.42}.control-row .danger-control{color:var(--red-700);border-color:var(--red-700)}.control-row .danger-control:hover:not(:disabled){background:var(--red-100)}.control-hint{margin-top:8px}.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}.login-assistant-body{display:flex;min-height:0}.login-assistant-card{width:100%;padding:22px 18px}.login-assistant-card h2{margin-top:14px;color:var(--sand-800);font:650 20px var(--font-display)}.login-assistant-card>p{margin-top:9px;color:var(--sand-600);font-size:12px;line-height:1.65}.login-steps{display:grid;gap:10px;margin:22px 0;padding-left:22px;color:var(--sand-700);font-size:12px;line-height:1.55}.secondary-browser-button{width:100%;margin-top:9px;padding:10px 12px;border:1px solid var(--pine-700);border-radius:999px;color:var(--pine-700);background:#fff;font-size:12px;font-weight:650}.secondary-browser-button:hover:not(:disabled){background:#0a66c214}.secondary-browser-button:disabled{opacity:.45}@media(prefers-reduced-motion:reduce){*,*:before,*:after{transition-duration:.01ms!important}}.execution-log{border-top:1px solid var(--sand-200);max-height:208px;overflow-y:auto}.log-row{display:grid;grid-template-columns:58px 1fr auto;align-items:baseline;gap:8px;padding:7px 15px;border-bottom:1px solid var(--sand-100)}.log-row:last-child{border-bottom:0}.log-time{color:var(--sand-600);font-size:10px;font-variant-numeric:tabular-nums}.log-note{min-width:0;overflow:hidden;font-size:11px;line-height:1.5;text-overflow:ellipsis;white-space:nowrap}.log-status{color:var(--sand-600);font-size:10px;white-space:nowrap}', Zv = ["AUTHENTICATED", "LOGIN_REQUIRED", "SECURITY_CHECK", "UNKNOWN"];
function Vv(f) {
  return typeof f == "string" && Zv.includes(f);
}
function Kv(f) {
  if (typeof f != "object" || f === null) return !1;
  const p = f;
  return !(!Vv(p.status) || p.profileUrl !== null && typeof p.profileUrl != "string");
}
function e0(f = globalThis) {
  const p = f.chrome;
  return p?.tabs ? p : null;
}
const Qn = { status: "UNKNOWN", profileUrl: null };
async function wv(f = globalThis) {
  const p = e0(f);
  if (!p) return Qn;
  let S;
  try {
    const [o] = await p.tabs.query({ active: !0, currentWindow: !0 });
    if (S = o?.url?.startsWith("https://www.linkedin.com/") ? o : void 0, !S) {
      const [C] = await p.tabs.query({ url: "https://www.linkedin.com/*" });
      S = C;
    }
  } catch {
    return Qn;
  }
  if (!S?.id) return Qn;
  try {
    const o = await p.tabs.sendMessage(S.id, { type: "AIVOYA_AUTH_STATE_READ" });
    return Kv(o) ? o : Qn;
  } catch {
    return Qn;
  }
}
function Jv() {
  const f = document.getElementById("root");
  if (!f) return;
  const p = document.createElement("div");
  p.style.cssText = "position:fixed;inset:0;width:100%;height:100%", f.appendChild(p);
  const S = p.attachShadow({ mode: "open" }), o = document.createElement("style");
  o.textContent = Qv;
  const C = document.createElement("div");
  C.id = "aivoya-sidepanel-root", C.style.height = "100%", S.append(o, C), Cm.createRoot(C).render(/* @__PURE__ */ h.jsx(
    Xv,
    {
      observeAsync: () => wv(),
      layoutMode: n0.mode,
      onLayoutModeChange: (Q) => {
        a0(Q);
      },
      detailCollapsed: !1
    }
  ));
}
function kv() {
  const f = e0();
  f && (f.tabs.onActivated.addListener(() => {
    window.dispatchEvent(new CustomEvent("aivoya:route-change"));
  }), f.tabs.onUpdated.addListener((p, S) => {
    S.status === "complete" && window.dispatchEvent(new CustomEvent("aivoya:route-change"));
  }));
}
const n0 = { mode: "SIDE_PANEL" };
async function Wv() {
  n0.mode = await t0(), Jv(), kv();
}
Wv();
export {
  wv as observeActiveLinkedInTab
};
