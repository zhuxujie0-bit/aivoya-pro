var Nf = { exports: {} }, Bn = {};
var Cd;
function Tm() {
  if (Cd) return Bn;
  Cd = 1;
  var f = /* @__PURE__ */ Symbol.for("react.transitional.element"), y = /* @__PURE__ */ Symbol.for("react.fragment");
  function b(r, M, H) {
    var L = null;
    if (H !== void 0 && (L = "" + H), M.key !== void 0 && (L = "" + M.key), "key" in M) {
      H = {};
      for (var W in M)
        W !== "key" && (H[W] = M[W]);
    } else H = M;
    return M = H.ref, {
      $$typeof: f,
      type: r,
      key: L,
      ref: M !== void 0 ? M : null,
      props: H
    };
  }
  return Bn.Fragment = y, Bn.jsx = b, Bn.jsxs = b, Bn;
}
var Hd;
function Nm() {
  return Hd || (Hd = 1, Nf.exports = Tm()), Nf.exports;
}
var h = Nm(), zf = { exports: {} }, Yn = {}, _f = { exports: {} }, Of = {};
var Ld;
function zm() {
  return Ld || (Ld = 1, (function(f) {
    function y(E, _) {
      var Y = E.length;
      E.push(_);
      l: for (; 0 < Y; ) {
        var al = Y - 1 >>> 1, il = E[al];
        if (0 < M(il, _))
          E[al] = _, E[Y] = il, Y = al;
        else break l;
      }
    }
    function b(E) {
      return E.length === 0 ? null : E[0];
    }
    function r(E) {
      if (E.length === 0) return null;
      var _ = E[0], Y = E.pop();
      if (Y !== _) {
        E[0] = Y;
        l: for (var al = 0, il = E.length, s = il >>> 1; al < s; ) {
          var A = 2 * (al + 1) - 1, O = E[A], R = A + 1, Z = E[R];
          if (0 > M(O, Y))
            R < il && 0 > M(Z, O) ? (E[al] = Z, E[R] = Y, al = R) : (E[al] = O, E[A] = Y, al = A);
          else if (R < il && 0 > M(Z, Y))
            E[al] = Z, E[R] = Y, al = R;
          else break l;
        }
      }
      return _;
    }
    function M(E, _) {
      var Y = E.sortIndex - _.sortIndex;
      return Y !== 0 ? Y : E.id - _.id;
    }
    if (f.unstable_now = void 0, typeof performance == "object" && typeof performance.now == "function") {
      var H = performance;
      f.unstable_now = function() {
        return H.now();
      };
    } else {
      var L = Date, W = L.now();
      f.unstable_now = function() {
        return L.now() - W;
      };
    }
    var U = [], N = [], G = 1, C = null, dl = 3, Ll = !1, jl = !1, xl = !1, Al = !1, Bl = typeof setTimeout == "function" ? setTimeout : null, lt = typeof clearTimeout == "function" ? clearTimeout : null, Ol = typeof setImmediate < "u" ? setImmediate : null;
    function Xl(E) {
      for (var _ = b(N); _ !== null; ) {
        if (_.callback === null) r(N);
        else if (_.startTime <= E)
          r(N), _.sortIndex = _.expirationTime, y(U, _);
        else break;
        _ = b(N);
      }
    }
    function Fl(E) {
      if (xl = !1, Xl(E), !jl)
        if (b(U) !== null)
          jl = !0, gl || (gl = !0, pl());
        else {
          var _ = b(N);
          _ !== null && Il(Fl, _.startTime - E);
        }
    }
    var gl = !1, Q = -1, Yl = 5, Cl = -1;
    function Ql() {
      return Al ? !0 : !(f.unstable_now() - Cl < Yl);
    }
    function ul() {
      if (Al = !1, gl) {
        var E = f.unstable_now();
        Cl = E;
        var _ = !0;
        try {
          l: {
            jl = !1, xl && (xl = !1, lt(Q), Q = -1), Ll = !0;
            var Y = dl;
            try {
              t: {
                for (Xl(E), C = b(U); C !== null && !(C.expirationTime > E && Ql()); ) {
                  var al = C.callback;
                  if (typeof al == "function") {
                    C.callback = null, dl = C.priorityLevel;
                    var il = al(
                      C.expirationTime <= E
                    );
                    if (E = f.unstable_now(), typeof il == "function") {
                      C.callback = il, Xl(E), _ = !0;
                      break t;
                    }
                    C === b(U) && r(U), Xl(E);
                  } else r(U);
                  C = b(U);
                }
                if (C !== null) _ = !0;
                else {
                  var s = b(N);
                  s !== null && Il(
                    Fl,
                    s.startTime - E
                  ), _ = !1;
                }
              }
              break l;
            } finally {
              C = null, dl = Y, Ll = !1;
            }
            _ = void 0;
          }
        } finally {
          _ ? pl() : gl = !1;
        }
      }
    }
    var pl;
    if (typeof Ol == "function")
      pl = function() {
        Ol(ul);
      };
    else if (typeof MessageChannel < "u") {
      var Zl = new MessageChannel(), nt = Zl.port2;
      Zl.port1.onmessage = ul, pl = function() {
        nt.postMessage(null);
      };
    } else
      pl = function() {
        Bl(ul, 0);
      };
    function Il(E, _) {
      Q = Bl(function() {
        E(f.unstable_now());
      }, _);
    }
    f.unstable_IdlePriority = 5, f.unstable_ImmediatePriority = 1, f.unstable_LowPriority = 4, f.unstable_NormalPriority = 3, f.unstable_Profiling = null, f.unstable_UserBlockingPriority = 2, f.unstable_cancelCallback = function(E) {
      E.callback = null;
    }, f.unstable_forceFrameRate = function(E) {
      0 > E || 125 < E ? console.error(
        "forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"
      ) : Yl = 0 < E ? Math.floor(1e3 / E) : 5;
    }, f.unstable_getCurrentPriorityLevel = function() {
      return dl;
    }, f.unstable_next = function(E) {
      switch (dl) {
        case 1:
        case 2:
        case 3:
          var _ = 3;
          break;
        default:
          _ = dl;
      }
      var Y = dl;
      dl = _;
      try {
        return E();
      } finally {
        dl = Y;
      }
    }, f.unstable_requestPaint = function() {
      Al = !0;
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
      var Y = dl;
      dl = E;
      try {
        return _();
      } finally {
        dl = Y;
      }
    }, f.unstable_scheduleCallback = function(E, _, Y) {
      var al = f.unstable_now();
      switch (typeof Y == "object" && Y !== null ? (Y = Y.delay, Y = typeof Y == "number" && 0 < Y ? al + Y : al) : Y = al, E) {
        case 1:
          var il = -1;
          break;
        case 2:
          il = 250;
          break;
        case 5:
          il = 1073741823;
          break;
        case 4:
          il = 1e4;
          break;
        default:
          il = 5e3;
      }
      return il = Y + il, E = {
        id: G++,
        callback: _,
        priorityLevel: E,
        startTime: Y,
        expirationTime: il,
        sortIndex: -1
      }, Y > al ? (E.sortIndex = Y, y(N, E), b(U) === null && E === b(N) && (xl ? (lt(Q), Q = -1) : xl = !0, Il(Fl, Y - al))) : (E.sortIndex = il, y(U, E), jl || Ll || (jl = !0, gl || (gl = !0, pl()))), E;
    }, f.unstable_shouldYield = Ql, f.unstable_wrapCallback = function(E) {
      var _ = dl;
      return function() {
        var Y = dl;
        dl = _;
        try {
          return E.apply(this, arguments);
        } finally {
          dl = Y;
        }
      };
    };
  })(Of)), Of;
}
var Bd;
function _m() {
  return Bd || (Bd = 1, _f.exports = zm()), _f.exports;
}
var Uf = { exports: {} }, V = {};
var Yd;
function Om() {
  if (Yd) return V;
  Yd = 1;
  var f = /* @__PURE__ */ Symbol.for("react.transitional.element"), y = /* @__PURE__ */ Symbol.for("react.portal"), b = /* @__PURE__ */ Symbol.for("react.fragment"), r = /* @__PURE__ */ Symbol.for("react.strict_mode"), M = /* @__PURE__ */ Symbol.for("react.profiler"), H = /* @__PURE__ */ Symbol.for("react.consumer"), L = /* @__PURE__ */ Symbol.for("react.context"), W = /* @__PURE__ */ Symbol.for("react.forward_ref"), U = /* @__PURE__ */ Symbol.for("react.suspense"), N = /* @__PURE__ */ Symbol.for("react.memo"), G = /* @__PURE__ */ Symbol.for("react.lazy"), C = /* @__PURE__ */ Symbol.for("react.activity"), dl = Symbol.iterator;
  function Ll(s) {
    return s === null || typeof s != "object" ? null : (s = dl && s[dl] || s["@@iterator"], typeof s == "function" ? s : null);
  }
  var jl = {
    isMounted: function() {
      return !1;
    },
    enqueueForceUpdate: function() {
    },
    enqueueReplaceState: function() {
    },
    enqueueSetState: function() {
    }
  }, xl = Object.assign, Al = {};
  function Bl(s, A, O) {
    this.props = s, this.context = A, this.refs = Al, this.updater = O || jl;
  }
  Bl.prototype.isReactComponent = {}, Bl.prototype.setState = function(s, A) {
    if (typeof s != "object" && typeof s != "function" && s != null)
      throw Error(
        "takes an object of state variables to update or a function which returns an object of state variables."
      );
    this.updater.enqueueSetState(this, s, A, "setState");
  }, Bl.prototype.forceUpdate = function(s) {
    this.updater.enqueueForceUpdate(this, s, "forceUpdate");
  };
  function lt() {
  }
  lt.prototype = Bl.prototype;
  function Ol(s, A, O) {
    this.props = s, this.context = A, this.refs = Al, this.updater = O || jl;
  }
  var Xl = Ol.prototype = new lt();
  Xl.constructor = Ol, xl(Xl, Bl.prototype), Xl.isPureReactComponent = !0;
  var Fl = Array.isArray;
  function gl() {
  }
  var Q = { H: null, A: null, T: null, S: null }, Yl = Object.prototype.hasOwnProperty;
  function Cl(s, A, O) {
    var R = O.ref;
    return {
      $$typeof: f,
      type: s,
      key: A,
      ref: R !== void 0 ? R : null,
      props: O
    };
  }
  function Ql(s, A) {
    return Cl(s.type, A, s.props);
  }
  function ul(s) {
    return typeof s == "object" && s !== null && s.$$typeof === f;
  }
  function pl(s) {
    var A = { "=": "=0", ":": "=2" };
    return "$" + s.replace(/[=:]/g, function(O) {
      return A[O];
    });
  }
  var Zl = /\/+/g;
  function nt(s, A) {
    return typeof s == "object" && s !== null && s.key != null ? pl("" + s.key) : A.toString(36);
  }
  function Il(s) {
    switch (s.status) {
      case "fulfilled":
        return s.value;
      case "rejected":
        throw s.reason;
      default:
        switch (typeof s.status == "string" ? s.then(gl, gl) : (s.status = "pending", s.then(
          function(A) {
            s.status === "pending" && (s.status = "fulfilled", s.value = A);
          },
          function(A) {
            s.status === "pending" && (s.status = "rejected", s.reason = A);
          }
        )), s.status) {
          case "fulfilled":
            return s.value;
          case "rejected":
            throw s.reason;
        }
    }
    throw s;
  }
  function E(s, A, O, R, Z) {
    var J = typeof s;
    (J === "undefined" || J === "boolean") && (s = null);
    var tl = !1;
    if (s === null) tl = !0;
    else
      switch (J) {
        case "bigint":
        case "string":
        case "number":
          tl = !0;
          break;
        case "object":
          switch (s.$$typeof) {
            case f:
            case y:
              tl = !0;
              break;
            case G:
              return tl = s._init, E(
                tl(s._payload),
                A,
                O,
                R,
                Z
              );
          }
      }
    if (tl)
      return Z = Z(s), tl = R === "" ? "." + nt(s, 0) : R, Fl(Z) ? (O = "", tl != null && (O = tl.replace(Zl, "$&/") + "/"), E(Z, A, O, "", function(Et) {
        return Et;
      })) : Z != null && (ul(Z) && (Z = Ql(
        Z,
        O + (Z.key == null || s && s.key === Z.key ? "" : ("" + Z.key).replace(
          Zl,
          "$&/"
        ) + "/") + tl
      )), A.push(Z)), 1;
    tl = 0;
    var Vl = R === "" ? "." : R + ":";
    if (Fl(s))
      for (var fl = 0; fl < s.length; fl++)
        R = s[fl], J = Vl + nt(R, fl), tl += E(
          R,
          A,
          O,
          J,
          Z
        );
    else if (fl = Ll(s), typeof fl == "function")
      for (s = fl.call(s), fl = 0; !(R = s.next()).done; )
        R = R.value, J = Vl + nt(R, fl++), tl += E(
          R,
          A,
          O,
          J,
          Z
        );
    else if (J === "object") {
      if (typeof s.then == "function")
        return E(
          Il(s),
          A,
          O,
          R,
          Z
        );
      throw A = String(s), Error(
        "Objects are not valid as a React child (found: " + (A === "[object Object]" ? "object with keys {" + Object.keys(s).join(", ") + "}" : A) + "). If you meant to render a collection of children, use an array instead."
      );
    }
    return tl;
  }
  function _(s, A, O) {
    if (s == null) return s;
    var R = [], Z = 0;
    return E(s, R, "", "", function(J) {
      return A.call(O, J, Z++);
    }), R;
  }
  function Y(s) {
    if (s._status === -1) {
      var A = s._result;
      A = A(), A.then(
        function(O) {
          (s._status === 0 || s._status === -1) && (s._status = 1, s._result = O);
        },
        function(O) {
          (s._status === 0 || s._status === -1) && (s._status = 2, s._result = O);
        }
      ), s._status === -1 && (s._status = 0, s._result = A);
    }
    if (s._status === 1) return s._result.default;
    throw s._result;
  }
  var al = typeof reportError == "function" ? reportError : function(s) {
    if (typeof window == "object" && typeof window.ErrorEvent == "function") {
      var A = new window.ErrorEvent("error", {
        bubbles: !0,
        cancelable: !0,
        message: typeof s == "object" && s !== null && typeof s.message == "string" ? String(s.message) : String(s),
        error: s
      });
      if (!window.dispatchEvent(A)) return;
    } else if (typeof process == "object" && typeof process.emit == "function") {
      process.emit("uncaughtException", s);
      return;
    }
    console.error(s);
  }, il = {
    map: _,
    forEach: function(s, A, O) {
      _(
        s,
        function() {
          A.apply(this, arguments);
        },
        O
      );
    },
    count: function(s) {
      var A = 0;
      return _(s, function() {
        A++;
      }), A;
    },
    toArray: function(s) {
      return _(s, function(A) {
        return A;
      }) || [];
    },
    only: function(s) {
      if (!ul(s))
        throw Error(
          "React.Children.only expected to receive a single React element child."
        );
      return s;
    }
  };
  return V.Activity = C, V.Children = il, V.Component = Bl, V.Fragment = b, V.Profiler = M, V.PureComponent = Ol, V.StrictMode = r, V.Suspense = U, V.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE = Q, V.__COMPILER_RUNTIME = {
    __proto__: null,
    c: function(s) {
      return Q.H.useMemoCache(s);
    }
  }, V.cache = function(s) {
    return function() {
      return s.apply(null, arguments);
    };
  }, V.cacheSignal = function() {
    return null;
  }, V.cloneElement = function(s, A, O) {
    if (s == null)
      throw Error(
        "The argument must be a React element, but you passed " + s + "."
      );
    var R = xl({}, s.props), Z = s.key;
    if (A != null)
      for (J in A.key !== void 0 && (Z = "" + A.key), A)
        !Yl.call(A, J) || J === "key" || J === "__self" || J === "__source" || J === "ref" && A.ref === void 0 || (R[J] = A[J]);
    var J = arguments.length - 2;
    if (J === 1) R.children = O;
    else if (1 < J) {
      for (var tl = Array(J), Vl = 0; Vl < J; Vl++)
        tl[Vl] = arguments[Vl + 2];
      R.children = tl;
    }
    return Cl(s.type, Z, R);
  }, V.createContext = function(s) {
    return s = {
      $$typeof: L,
      _currentValue: s,
      _currentValue2: s,
      _threadCount: 0,
      Provider: null,
      Consumer: null
    }, s.Provider = s, s.Consumer = {
      $$typeof: H,
      _context: s
    }, s;
  }, V.createElement = function(s, A, O) {
    var R, Z = {}, J = null;
    if (A != null)
      for (R in A.key !== void 0 && (J = "" + A.key), A)
        Yl.call(A, R) && R !== "key" && R !== "__self" && R !== "__source" && (Z[R] = A[R]);
    var tl = arguments.length - 2;
    if (tl === 1) Z.children = O;
    else if (1 < tl) {
      for (var Vl = Array(tl), fl = 0; fl < tl; fl++)
        Vl[fl] = arguments[fl + 2];
      Z.children = Vl;
    }
    if (s && s.defaultProps)
      for (R in tl = s.defaultProps, tl)
        Z[R] === void 0 && (Z[R] = tl[R]);
    return Cl(s, J, Z);
  }, V.createRef = function() {
    return { current: null };
  }, V.forwardRef = function(s) {
    return { $$typeof: W, render: s };
  }, V.isValidElement = ul, V.lazy = function(s) {
    return {
      $$typeof: G,
      _payload: { _status: -1, _result: s },
      _init: Y
    };
  }, V.memo = function(s, A) {
    return {
      $$typeof: N,
      type: s,
      compare: A === void 0 ? null : A
    };
  }, V.startTransition = function(s) {
    var A = Q.T, O = {};
    Q.T = O;
    try {
      var R = s(), Z = Q.S;
      Z !== null && Z(O, R), typeof R == "object" && R !== null && typeof R.then == "function" && R.then(gl, al);
    } catch (J) {
      al(J);
    } finally {
      A !== null && O.types !== null && (A.types = O.types), Q.T = A;
    }
  }, V.unstable_useCacheRefresh = function() {
    return Q.H.useCacheRefresh();
  }, V.use = function(s) {
    return Q.H.use(s);
  }, V.useActionState = function(s, A, O) {
    return Q.H.useActionState(s, A, O);
  }, V.useCallback = function(s, A) {
    return Q.H.useCallback(s, A);
  }, V.useContext = function(s) {
    return Q.H.useContext(s);
  }, V.useDebugValue = function() {
  }, V.useDeferredValue = function(s, A) {
    return Q.H.useDeferredValue(s, A);
  }, V.useEffect = function(s, A) {
    return Q.H.useEffect(s, A);
  }, V.useEffectEvent = function(s) {
    return Q.H.useEffectEvent(s);
  }, V.useId = function() {
    return Q.H.useId();
  }, V.useImperativeHandle = function(s, A, O) {
    return Q.H.useImperativeHandle(s, A, O);
  }, V.useInsertionEffect = function(s, A) {
    return Q.H.useInsertionEffect(s, A);
  }, V.useLayoutEffect = function(s, A) {
    return Q.H.useLayoutEffect(s, A);
  }, V.useMemo = function(s, A) {
    return Q.H.useMemo(s, A);
  }, V.useOptimistic = function(s, A) {
    return Q.H.useOptimistic(s, A);
  }, V.useReducer = function(s, A, O) {
    return Q.H.useReducer(s, A, O);
  }, V.useRef = function(s) {
    return Q.H.useRef(s);
  }, V.useState = function(s) {
    return Q.H.useState(s);
  }, V.useSyncExternalStore = function(s, A, O) {
    return Q.H.useSyncExternalStore(
      s,
      A,
      O
    );
  }, V.useTransition = function() {
    return Q.H.useTransition();
  }, V.version = "19.2.3", V;
}
var qd;
function jf() {
  return qd || (qd = 1, Uf.exports = Om()), Uf.exports;
}
var Df = { exports: {} }, Pl = {};
var Gd;
function Um() {
  if (Gd) return Pl;
  Gd = 1;
  var f = jf();
  function y(U) {
    var N = "https://react.dev/errors/" + U;
    if (1 < arguments.length) {
      N += "?args[]=" + encodeURIComponent(arguments[1]);
      for (var G = 2; G < arguments.length; G++)
        N += "&args[]=" + encodeURIComponent(arguments[G]);
    }
    return "Minified React error #" + U + "; visit " + N + " for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";
  }
  function b() {
  }
  var r = {
    d: {
      f: b,
      r: function() {
        throw Error(y(522));
      },
      D: b,
      C: b,
      L: b,
      m: b,
      X: b,
      S: b,
      M: b
    },
    p: 0,
    findDOMNode: null
  }, M = /* @__PURE__ */ Symbol.for("react.portal");
  function H(U, N, G) {
    var C = 3 < arguments.length && arguments[3] !== void 0 ? arguments[3] : null;
    return {
      $$typeof: M,
      key: C == null ? null : "" + C,
      children: U,
      containerInfo: N,
      implementation: G
    };
  }
  var L = f.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  function W(U, N) {
    if (U === "font") return "";
    if (typeof N == "string")
      return N === "use-credentials" ? N : "";
  }
  return Pl.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE = r, Pl.createPortal = function(U, N) {
    var G = 2 < arguments.length && arguments[2] !== void 0 ? arguments[2] : null;
    if (!N || N.nodeType !== 1 && N.nodeType !== 9 && N.nodeType !== 11)
      throw Error(y(299));
    return H(U, N, null, G);
  }, Pl.flushSync = function(U) {
    var N = L.T, G = r.p;
    try {
      if (L.T = null, r.p = 2, U) return U();
    } finally {
      L.T = N, r.p = G, r.d.f();
    }
  }, Pl.preconnect = function(U, N) {
    typeof U == "string" && (N ? (N = N.crossOrigin, N = typeof N == "string" ? N === "use-credentials" ? N : "" : void 0) : N = null, r.d.C(U, N));
  }, Pl.prefetchDNS = function(U) {
    typeof U == "string" && r.d.D(U);
  }, Pl.preinit = function(U, N) {
    if (typeof U == "string" && N && typeof N.as == "string") {
      var G = N.as, C = W(G, N.crossOrigin), dl = typeof N.integrity == "string" ? N.integrity : void 0, Ll = typeof N.fetchPriority == "string" ? N.fetchPriority : void 0;
      G === "style" ? r.d.S(
        U,
        typeof N.precedence == "string" ? N.precedence : void 0,
        {
          crossOrigin: C,
          integrity: dl,
          fetchPriority: Ll
        }
      ) : G === "script" && r.d.X(U, {
        crossOrigin: C,
        integrity: dl,
        fetchPriority: Ll,
        nonce: typeof N.nonce == "string" ? N.nonce : void 0
      });
    }
  }, Pl.preinitModule = function(U, N) {
    if (typeof U == "string")
      if (typeof N == "object" && N !== null) {
        if (N.as == null || N.as === "script") {
          var G = W(
            N.as,
            N.crossOrigin
          );
          r.d.M(U, {
            crossOrigin: G,
            integrity: typeof N.integrity == "string" ? N.integrity : void 0,
            nonce: typeof N.nonce == "string" ? N.nonce : void 0
          });
        }
      } else N == null && r.d.M(U);
  }, Pl.preload = function(U, N) {
    if (typeof U == "string" && typeof N == "object" && N !== null && typeof N.as == "string") {
      var G = N.as, C = W(G, N.crossOrigin);
      r.d.L(U, G, {
        crossOrigin: C,
        integrity: typeof N.integrity == "string" ? N.integrity : void 0,
        nonce: typeof N.nonce == "string" ? N.nonce : void 0,
        type: typeof N.type == "string" ? N.type : void 0,
        fetchPriority: typeof N.fetchPriority == "string" ? N.fetchPriority : void 0,
        referrerPolicy: typeof N.referrerPolicy == "string" ? N.referrerPolicy : void 0,
        imageSrcSet: typeof N.imageSrcSet == "string" ? N.imageSrcSet : void 0,
        imageSizes: typeof N.imageSizes == "string" ? N.imageSizes : void 0,
        media: typeof N.media == "string" ? N.media : void 0
      });
    }
  }, Pl.preloadModule = function(U, N) {
    if (typeof U == "string")
      if (N) {
        var G = W(N.as, N.crossOrigin);
        r.d.m(U, {
          as: typeof N.as == "string" && N.as !== "script" ? N.as : void 0,
          crossOrigin: G,
          integrity: typeof N.integrity == "string" ? N.integrity : void 0
        });
      } else r.d.m(U);
  }, Pl.requestFormReset = function(U) {
    r.d.r(U);
  }, Pl.unstable_batchedUpdates = function(U, N) {
    return U(N);
  }, Pl.useFormState = function(U, N, G) {
    return L.H.useFormState(U, N, G);
  }, Pl.useFormStatus = function() {
    return L.H.useHostTransitionStatus();
  }, Pl.version = "19.2.3", Pl;
}
var Xd;
function Dm() {
  if (Xd) return Df.exports;
  Xd = 1;
  function f() {
    if (!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ > "u" || typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE != "function"))
      try {
        __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(f);
      } catch (y) {
        console.error(y);
      }
  }
  return f(), Df.exports = Um(), Df.exports;
}
var Qd;
function Mm() {
  if (Qd) return Yn;
  Qd = 1;
  var f = _m(), y = jf(), b = Dm();
  function r(l) {
    var t = "https://react.dev/errors/" + l;
    if (1 < arguments.length) {
      t += "?args[]=" + encodeURIComponent(arguments[1]);
      for (var a = 2; a < arguments.length; a++)
        t += "&args[]=" + encodeURIComponent(arguments[a]);
    }
    return "Minified React error #" + l + "; visit " + t + " for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";
  }
  function M(l) {
    return !(!l || l.nodeType !== 1 && l.nodeType !== 9 && l.nodeType !== 11);
  }
  function H(l) {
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
  function L(l) {
    if (l.tag === 13) {
      var t = l.memoizedState;
      if (t === null && (l = l.alternate, l !== null && (t = l.memoizedState)), t !== null) return t.dehydrated;
    }
    return null;
  }
  function W(l) {
    if (l.tag === 31) {
      var t = l.memoizedState;
      if (t === null && (l = l.alternate, l !== null && (t = l.memoizedState)), t !== null) return t.dehydrated;
    }
    return null;
  }
  function U(l) {
    if (H(l) !== l)
      throw Error(r(188));
  }
  function N(l) {
    var t = l.alternate;
    if (!t) {
      if (t = H(l), t === null) throw Error(r(188));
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
        throw Error(r(188));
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
          if (!i) throw Error(r(189));
        }
      }
      if (a.alternate !== e) throw Error(r(190));
    }
    if (a.tag !== 3) throw Error(r(188));
    return a.stateNode.current === a ? l : t;
  }
  function G(l) {
    var t = l.tag;
    if (t === 5 || t === 26 || t === 27 || t === 6) return l;
    for (l = l.child; l !== null; ) {
      if (t = G(l), t !== null) return t;
      l = l.sibling;
    }
    return null;
  }
  var C = Object.assign, dl = /* @__PURE__ */ Symbol.for("react.element"), Ll = /* @__PURE__ */ Symbol.for("react.transitional.element"), jl = /* @__PURE__ */ Symbol.for("react.portal"), xl = /* @__PURE__ */ Symbol.for("react.fragment"), Al = /* @__PURE__ */ Symbol.for("react.strict_mode"), Bl = /* @__PURE__ */ Symbol.for("react.profiler"), lt = /* @__PURE__ */ Symbol.for("react.consumer"), Ol = /* @__PURE__ */ Symbol.for("react.context"), Xl = /* @__PURE__ */ Symbol.for("react.forward_ref"), Fl = /* @__PURE__ */ Symbol.for("react.suspense"), gl = /* @__PURE__ */ Symbol.for("react.suspense_list"), Q = /* @__PURE__ */ Symbol.for("react.memo"), Yl = /* @__PURE__ */ Symbol.for("react.lazy"), Cl = /* @__PURE__ */ Symbol.for("react.activity"), Ql = /* @__PURE__ */ Symbol.for("react.memo_cache_sentinel"), ul = Symbol.iterator;
  function pl(l) {
    return l === null || typeof l != "object" ? null : (l = ul && l[ul] || l["@@iterator"], typeof l == "function" ? l : null);
  }
  var Zl = /* @__PURE__ */ Symbol.for("react.client.reference");
  function nt(l) {
    if (l == null) return null;
    if (typeof l == "function")
      return l.$$typeof === Zl ? null : l.displayName || l.name || null;
    if (typeof l == "string") return l;
    switch (l) {
      case xl:
        return "Fragment";
      case Bl:
        return "Profiler";
      case Al:
        return "StrictMode";
      case Fl:
        return "Suspense";
      case gl:
        return "SuspenseList";
      case Cl:
        return "Activity";
    }
    if (typeof l == "object")
      switch (l.$$typeof) {
        case jl:
          return "Portal";
        case Ol:
          return l.displayName || "Context";
        case lt:
          return (l._context.displayName || "Context") + ".Consumer";
        case Xl:
          var t = l.render;
          return l = l.displayName, l || (l = t.displayName || t.name || "", l = l !== "" ? "ForwardRef(" + l + ")" : "ForwardRef"), l;
        case Q:
          return t = l.displayName || null, t !== null ? t : nt(l.type) || "Memo";
        case Yl:
          t = l._payload, l = l._init;
          try {
            return nt(l(t));
          } catch {
          }
      }
    return null;
  }
  var Il = Array.isArray, E = y.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE, _ = b.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE, Y = {
    pending: !1,
    data: null,
    method: null,
    action: null
  }, al = [], il = -1;
  function s(l) {
    return { current: l };
  }
  function A(l) {
    0 > il || (l.current = al[il], al[il] = null, il--);
  }
  function O(l, t) {
    il++, al[il] = l.current, l.current = t;
  }
  var R = s(null), Z = s(null), J = s(null), tl = s(null);
  function Vl(l, t) {
    switch (O(J, t), O(Z, l), O(R, null), t.nodeType) {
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
    A(R), O(R, l);
  }
  function fl() {
    A(R), A(Z), A(J);
  }
  function Et(l) {
    l.memoizedState !== null && O(tl, l);
    var t = R.current, a = nd(t, l.type);
    t !== a && (O(Z, l), O(R, a));
  }
  function Ma(l) {
    Z.current === l && (A(R), A(Z)), tl.current === l && (A(tl), jn._currentValue = Y);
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
  var Ra = !1;
  function le(l, t) {
    if (!l || Ra) return "";
    Ra = !0;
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
                  var g = S;
                }
                Reflect.construct(l, [], z);
              } else {
                try {
                  z.call();
                } catch (S) {
                  g = S;
                }
                l.call(z.prototype);
              }
            } else {
              try {
                throw Error();
              } catch (S) {
                g = S;
              }
              (z = l()) && typeof z.catch == "function" && z.catch(function() {
              });
            }
          } catch (S) {
            if (S && g && typeof S.stack == "string")
              return [S.stack, g.stack];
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
        var o = i.split(`
`), p = c.split(`
`);
        for (n = e = 0; e < o.length && !o[e].includes("DetermineComponentFrameRoot"); )
          e++;
        for (; n < p.length && !p[n].includes(
          "DetermineComponentFrameRoot"
        ); )
          n++;
        if (e === o.length || n === p.length)
          for (e = o.length - 1, n = p.length - 1; 1 <= e && 0 <= n && o[e] !== p[n]; )
            n--;
        for (; 1 <= e && 0 <= n; e--, n--)
          if (o[e] !== p[n]) {
            if (e !== 1 || n !== 1)
              do
                if (e--, n--, 0 > n || o[e] !== p[n]) {
                  var x = `
` + o[e].replace(" at new ", " at ");
                  return l.displayName && x.includes("<anonymous>") && (x = x.replace("<anonymous>", l.displayName)), x;
                }
              while (1 <= e && 0 <= n);
            break;
          }
      }
    } finally {
      Ra = !1, Error.prepareStackTrace = a;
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
  var Xt = Object.prototype.hasOwnProperty, Qe = f.unstable_scheduleCallback, ja = f.unstable_cancelCallback, X = f.unstable_shouldYield, Ze = f.unstable_requestPaint, tt = f.unstable_now, Zn = f.unstable_getCurrentPriorityLevel, Vn = f.unstable_ImmediatePriority, Hf = f.unstable_UserBlockingPriority, Kn = f.unstable_NormalPriority, u0 = f.unstable_LowPriority, Lf = f.unstable_IdlePriority, i0 = f.log, c0 = f.unstable_setDisableYieldValue, Ve = null, dt = null;
  function ia(l) {
    if (typeof i0 == "function" && c0(l), dt && typeof dt.setStrictMode == "function")
      try {
        dt.setStrictMode(Ve, l);
      } catch {
      }
  }
  var ht = Math.clz32 ? Math.clz32 : o0, f0 = Math.log, s0 = Math.LN2;
  function o0(l) {
    return l >>>= 0, l === 0 ? 32 : 31 - (f0(l) / s0 | 0) | 0;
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
  function $n(l, t, a) {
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
  function di(l) {
    for (var t = [], a = 0; 31 > a; a++) t.push(l);
    return t;
  }
  function we(l, t) {
    l.pendingLanes |= t, t !== 268435456 && (l.suspendedLanes = 0, l.pingedLanes = 0, l.warmLanes = 0);
  }
  function d0(l, t, a, e, n, u) {
    var i = l.pendingLanes;
    l.pendingLanes = a, l.suspendedLanes = 0, l.pingedLanes = 0, l.warmLanes = 0, l.expiredLanes &= a, l.entangledLanes &= a, l.errorRecoveryDisabledLanes &= a, l.shellSuspendCounter = 0;
    var c = l.entanglements, o = l.expirationTimes, p = l.hiddenUpdates;
    for (a = i & ~a; 0 < a; ) {
      var x = 31 - ht(a), z = 1 << x;
      c[x] = 0, o[x] = -1;
      var g = p[x];
      if (g !== null)
        for (p[x] = null, x = 0; x < g.length; x++) {
          var S = g[x];
          S !== null && (S.lane &= -536870913);
        }
      a &= ~z;
    }
    e !== 0 && Yf(l, e, 0), u !== 0 && n === 0 && l.tag !== 0 && (l.suspendedLanes |= u & ~(i & ~t));
  }
  function Yf(l, t, a) {
    l.pendingLanes |= t, l.suspendedLanes &= ~t;
    var e = 31 - ht(t);
    l.entangledLanes |= t, l.entanglements[e] = l.entanglements[e] | 1073741824 | a & 261930;
  }
  function qf(l, t) {
    var a = l.entangledLanes |= t;
    for (l = l.entanglements; a; ) {
      var e = 31 - ht(a), n = 1 << e;
      n & t | l[e] & t && (l[e] |= t), a &= ~n;
    }
  }
  function Gf(l, t) {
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
  var ca = Math.random().toString(36).slice(2), Kl = "__reactFiber$" + ca, ut = "__reactProps$" + ca, te = "__reactContainer$" + ca, vi = "__reactEvents$" + ca, h0 = "__reactListeners$" + ca, m0 = "__reactHandles$" + ca, Zf = "__reactResources$" + ca, Je = "__reactMarker$" + ca;
  function yi(l) {
    delete l[Kl], delete l[ut], delete l[vi], delete l[h0], delete l[m0];
  }
  function ae(l) {
    var t = l[Kl];
    if (t) return t;
    for (var a = l.parentNode; a; ) {
      if (t = a[te] || a[Kl]) {
        if (a = t.alternate, t.child !== null || a !== null && a.child !== null)
          for (l = rd(l); l !== null; ) {
            if (a = l[Kl]) return a;
            l = rd(l);
          }
        return t;
      }
      l = a, a = l.parentNode;
    }
    return null;
  }
  function ee(l) {
    if (l = l[Kl] || l[te]) {
      var t = l.tag;
      if (t === 5 || t === 6 || t === 13 || t === 31 || t === 26 || t === 27 || t === 3)
        return l;
    }
    return null;
  }
  function ke(l) {
    var t = l.tag;
    if (t === 5 || t === 26 || t === 27 || t === 6) return l.stateNode;
    throw Error(r(33));
  }
  function ne(l) {
    var t = l[Zf];
    return t || (t = l[Zf] = { hoistableStyles: /* @__PURE__ */ new Map(), hoistableScripts: /* @__PURE__ */ new Map() }), t;
  }
  function ql(l) {
    l[Je] = !0;
  }
  var Vf = /* @__PURE__ */ new Set(), Kf = {};
  function Ha(l, t) {
    ue(l, t), ue(l + "Capture", t);
  }
  function ue(l, t) {
    for (Kf[l] = t, l = 0; l < t.length; l++)
      Vf.add(t[l]);
  }
  var v0 = RegExp(
    "^[:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD][:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]*$"
  ), wf = {}, Jf = {};
  function y0(l) {
    return Xt.call(Jf, l) ? !0 : Xt.call(wf, l) ? !1 : v0.test(l) ? Jf[l] = !0 : (wf[l] = !0, !1);
  }
  function Wn(l, t, a) {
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
  function Qt(l, t, a, e) {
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
  function xt(l) {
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
  function pi(l) {
    if (!l._valueTracker) {
      var t = kf(l) ? "checked" : "value";
      l._valueTracker = p0(
        l,
        t,
        "" + l[t]
      );
    }
  }
  function $f(l) {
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
  function At(l) {
    return l.replace(
      g0,
      function(t) {
        return "\\" + t.charCodeAt(0).toString(16) + " ";
      }
    );
  }
  function gi(l, t, a, e, n, u, i, c) {
    l.name = "", i != null && typeof i != "function" && typeof i != "symbol" && typeof i != "boolean" ? l.type = i : l.removeAttribute("type"), t != null ? i === "number" ? (t === 0 && l.value === "" || l.value != t) && (l.value = "" + xt(t)) : l.value !== "" + xt(t) && (l.value = "" + xt(t)) : i !== "submit" && i !== "reset" || l.removeAttribute("value"), t != null ? bi(l, i, xt(t)) : a != null ? bi(l, i, xt(a)) : e != null && l.removeAttribute("value"), n == null && u != null && (l.defaultChecked = !!u), n != null && (l.checked = n && typeof n != "function" && typeof n != "symbol"), c != null && typeof c != "function" && typeof c != "symbol" && typeof c != "boolean" ? l.name = "" + xt(c) : l.removeAttribute("name");
  }
  function Wf(l, t, a, e, n, u, i, c) {
    if (u != null && typeof u != "function" && typeof u != "symbol" && typeof u != "boolean" && (l.type = u), t != null || a != null) {
      if (!(u !== "submit" && u !== "reset" || t != null)) {
        pi(l);
        return;
      }
      a = a != null ? "" + xt(a) : "", t = t != null ? "" + xt(t) : a, c || t === l.value || (l.value = t), l.defaultValue = t;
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
      for (a = "" + xt(a), t = null, n = 0; n < l.length; n++) {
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
    if (t != null && (t = "" + xt(t), t !== l.value && (l.value = t), a == null)) {
      l.defaultValue !== t && (l.defaultValue = t);
      return;
    }
    l.defaultValue = a != null ? "" + xt(a) : "";
  }
  function If(l, t, a, e) {
    if (t == null) {
      if (e != null) {
        if (a != null) throw Error(r(92));
        if (Il(e)) {
          if (1 < e.length) throw Error(r(93));
          e = e[0];
        }
        a = e;
      }
      a == null && (a = ""), t = a;
    }
    a = xt(t), l.defaultValue = a, e = l.textContent, e === a && e !== "" && e !== null && (l.value = e), pi(l);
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
      throw Error(r(62));
    if (l = l.style, a != null) {
      for (var e in a)
        !a.hasOwnProperty(e) || t != null && t.hasOwnProperty(e) || (e.indexOf("--") === 0 ? l.setProperty(e, "") : e === "float" ? l.cssFloat = "" : l[e] = "");
      for (var n in t)
        e = t[n], t.hasOwnProperty(n) && a[n] !== e && Pf(l, n, e);
    } else
      for (var u in t)
        t.hasOwnProperty(u) && Pf(l, u, t[u]);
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
  function Zt() {
  }
  var Ei = null;
  function xi(l) {
    return l = l.target || l.srcElement || window, l.correspondingUseElement && (l = l.correspondingUseElement), l.nodeType === 3 ? l.parentNode : l;
  }
  var fe = null, se = null;
  function ts(l) {
    var t = ee(l);
    if (t && (l = t.stateNode)) {
      var a = l[ut] || null;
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
                var n = e[ut] || null;
                if (!n) throw Error(r(90));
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
              e = a[t], e.form === l.form && $f(e);
          }
          break l;
        case "textarea":
          Ff(l, a.value, a.defaultValue);
          break l;
        case "select":
          t = a.value, t != null && ie(l, !!a.multiple, t, !1);
      }
    }
  }
  var Ai = !1;
  function as(l, t, a) {
    if (Ai) return l(t, a);
    Ai = !0;
    try {
      var e = l(t);
      return e;
    } finally {
      if (Ai = !1, (fe !== null || se !== null) && (Gu(), fe && (t = fe, l = se, se = fe = null, ts(t), l)))
        for (t = 0; t < l.length; t++) ts(l[t]);
    }
  }
  function $e(l, t) {
    var a = l.stateNode;
    if (a === null) return null;
    var e = a[ut] || null;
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
        r(231, t, typeof a)
      );
    return a;
  }
  var Vt = !(typeof window > "u" || typeof window.document > "u" || typeof window.document.createElement > "u"), Ti = !1;
  if (Vt)
    try {
      var We = {};
      Object.defineProperty(We, "passive", {
        get: function() {
          Ti = !0;
        }
      }), window.addEventListener("test", We, We), window.removeEventListener("test", We, We);
    } catch {
      Ti = !1;
    }
  var fa = null, Ni = null, lu = null;
  function es() {
    if (lu) return lu;
    var l, t = Ni, a = t.length, e, n = "value" in fa ? fa.value : fa.textContent, u = n.length;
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
  function it(l) {
    function t(a, e, n, u, i) {
      this._reactName = a, this._targetInst = n, this.type = e, this.nativeEvent = u, this.target = i, this.currentTarget = null;
      for (var c in l)
        l.hasOwnProperty(c) && (a = l[c], this[c] = a ? a(u) : u[c]);
      return this.isDefaultPrevented = (u.defaultPrevented != null ? u.defaultPrevented : u.returnValue === !1) ? au : ns, this.isPropagationStopped = ns, this;
    }
    return C(t.prototype, {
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
  var La = {
    eventPhase: 0,
    bubbles: 0,
    cancelable: 0,
    timeStamp: function(l) {
      return l.timeStamp || Date.now();
    },
    defaultPrevented: 0,
    isTrusted: 0
  }, eu = it(La), Fe = C({}, La, { view: 0, detail: 0 }), x0 = it(Fe), zi, _i, Ie, nu = C({}, Fe, {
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
      return "movementX" in l ? l.movementX : (l !== Ie && (Ie && l.type === "mousemove" ? (zi = l.screenX - Ie.screenX, _i = l.screenY - Ie.screenY) : _i = zi = 0, Ie = l), zi);
    },
    movementY: function(l) {
      return "movementY" in l ? l.movementY : _i;
    }
  }), us = it(nu), A0 = C({}, nu, { dataTransfer: 0 }), T0 = it(A0), N0 = C({}, Fe, { relatedTarget: 0 }), Oi = it(N0), z0 = C({}, La, {
    animationName: 0,
    elapsedTime: 0,
    pseudoElement: 0
  }), _0 = it(z0), O0 = C({}, La, {
    clipboardData: function(l) {
      return "clipboardData" in l ? l.clipboardData : window.clipboardData;
    }
  }), U0 = it(O0), D0 = C({}, La, { data: 0 }), is = it(D0), M0 = {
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
  }, j0 = {
    Alt: "altKey",
    Control: "ctrlKey",
    Meta: "metaKey",
    Shift: "shiftKey"
  };
  function C0(l) {
    var t = this.nativeEvent;
    return t.getModifierState ? t.getModifierState(l) : (l = j0[l]) ? !!t[l] : !1;
  }
  function Ui() {
    return C0;
  }
  var H0 = C({}, Fe, {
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
  }), L0 = it(H0), B0 = C({}, nu, {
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
  }), cs = it(B0), Y0 = C({}, Fe, {
    touches: 0,
    targetTouches: 0,
    changedTouches: 0,
    altKey: 0,
    metaKey: 0,
    ctrlKey: 0,
    shiftKey: 0,
    getModifierState: Ui
  }), q0 = it(Y0), G0 = C({}, La, {
    propertyName: 0,
    elapsedTime: 0,
    pseudoElement: 0
  }), X0 = it(G0), Q0 = C({}, nu, {
    deltaX: function(l) {
      return "deltaX" in l ? l.deltaX : "wheelDeltaX" in l ? -l.wheelDeltaX : 0;
    },
    deltaY: function(l) {
      return "deltaY" in l ? l.deltaY : "wheelDeltaY" in l ? -l.wheelDeltaY : "wheelDelta" in l ? -l.wheelDelta : 0;
    },
    deltaZ: 0,
    deltaMode: 0
  }), Z0 = it(Q0), V0 = C({}, La, {
    newState: 0,
    oldState: 0
  }), K0 = it(V0), w0 = [9, 13, 27, 32], Di = Vt && "CompositionEvent" in window, Pe = null;
  Vt && "documentMode" in document && (Pe = document.documentMode);
  var J0 = Vt && "TextEvent" in window && !Pe, fs = Vt && (!Di || Pe && 8 < Pe && 11 >= Pe), ss = " ", os = !1;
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
  var oe = !1;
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
  function $0(l, t) {
    if (oe)
      return l === "compositionend" || !Di && rs(l, t) ? (l = es(), lu = Ni = fa = null, oe = !1, l) : null;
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
  var W0 = {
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
    return t === "input" ? !!W0[l.type] : t === "textarea";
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
  function F0(l) {
    Fr(l, 0);
  }
  function uu(l) {
    var t = ke(l);
    if ($f(t)) return l;
  }
  function vs(l, t) {
    if (l === "change") return t;
  }
  var ys = !1;
  if (Vt) {
    var Mi;
    if (Vt) {
      var Ri = "oninput" in document;
      if (!Ri) {
        var ps = document.createElement("div");
        ps.setAttribute("oninput", "return;"), Ri = typeof ps.oninput == "function";
      }
      Mi = Ri;
    } else Mi = !1;
    ys = Mi && (!document.documentMode || 9 < document.documentMode);
  }
  function gs() {
    ln && (ln.detachEvent("onpropertychange", bs), tn = ln = null);
  }
  function bs(l) {
    if (l.propertyName === "value" && uu(tn)) {
      var t = [];
      ms(
        t,
        tn,
        l,
        xi(l)
      ), as(F0, t);
    }
  }
  function I0(l, t, a) {
    l === "focusin" ? (gs(), ln = t, tn = a, ln.attachEvent("onpropertychange", bs)) : l === "focusout" && gs();
  }
  function P0(l) {
    if (l === "selectionchange" || l === "keyup" || l === "keydown")
      return uu(tn);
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
  var mt = typeof Object.is == "function" ? Object.is : ah;
  function an(l, t) {
    if (mt(l, t)) return !0;
    if (typeof l != "object" || l === null || typeof t != "object" || t === null)
      return !1;
    var a = Object.keys(l), e = Object.keys(t);
    if (a.length !== e.length) return !1;
    for (e = 0; e < a.length; e++) {
      var n = a[e];
      if (!Xt.call(t, n) || !mt(l[n], t[n]))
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
  var eh = Vt && "documentMode" in document && 11 >= document.documentMode, re = null, Ci = null, en = null, Hi = !1;
  function Ts(l, t, a) {
    var e = a.window === a ? a.document : a.nodeType === 9 ? a : a.ownerDocument;
    Hi || re == null || re !== In(e) || (e = re, "selectionStart" in e && ji(e) ? e = { start: e.selectionStart, end: e.selectionEnd } : (e = (e.ownerDocument && e.ownerDocument.defaultView || window).getSelection(), e = {
      anchorNode: e.anchorNode,
      anchorOffset: e.anchorOffset,
      focusNode: e.focusNode,
      focusOffset: e.focusOffset
    }), en && an(en, e) || (en = e, e = Ju(Ci, "onSelect"), 0 < e.length && (t = new eu(
      "onSelect",
      "select",
      null,
      t,
      a
    ), l.push({ event: t, listeners: e }), t.target = re)));
  }
  function Ba(l, t) {
    var a = {};
    return a[l.toLowerCase()] = t.toLowerCase(), a["Webkit" + l] = "webkit" + t, a["Moz" + l] = "moz" + t, a;
  }
  var de = {
    animationend: Ba("Animation", "AnimationEnd"),
    animationiteration: Ba("Animation", "AnimationIteration"),
    animationstart: Ba("Animation", "AnimationStart"),
    transitionrun: Ba("Transition", "TransitionRun"),
    transitionstart: Ba("Transition", "TransitionStart"),
    transitioncancel: Ba("Transition", "TransitionCancel"),
    transitionend: Ba("Transition", "TransitionEnd")
  }, Li = {}, Ns = {};
  Vt && (Ns = document.createElement("div").style, "AnimationEvent" in window || (delete de.animationend.animation, delete de.animationiteration.animation, delete de.animationstart.animation), "TransitionEvent" in window || delete de.transitionend.transition);
  function Ya(l) {
    if (Li[l]) return Li[l];
    if (!de[l]) return l;
    var t = de[l], a;
    for (a in t)
      if (t.hasOwnProperty(a) && a in Ns)
        return Li[l] = t[a];
    return l;
  }
  var zs = Ya("animationend"), _s = Ya("animationiteration"), Os = Ya("animationstart"), nh = Ya("transitionrun"), uh = Ya("transitionstart"), ih = Ya("transitioncancel"), Us = Ya("transitionend"), Ds = /* @__PURE__ */ new Map(), Bi = "abort auxClick beforeToggle cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(
    " "
  );
  Bi.push("scrollEnd");
  function jt(l, t) {
    Ds.set(l, t), Ha(t, [l]);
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
  }, Tt = [], he = 0, Yi = 0;
  function cu() {
    for (var l = he, t = Yi = he = 0; t < l; ) {
      var a = Tt[t];
      Tt[t++] = null;
      var e = Tt[t];
      Tt[t++] = null;
      var n = Tt[t];
      Tt[t++] = null;
      var u = Tt[t];
      if (Tt[t++] = null, e !== null && n !== null) {
        var i = e.pending;
        i === null ? n.next = n : (n.next = i.next, i.next = n), e.pending = n;
      }
      u !== 0 && Ms(a, n, u);
    }
  }
  function fu(l, t, a, e) {
    Tt[he++] = l, Tt[he++] = t, Tt[he++] = a, Tt[he++] = e, Yi |= e, l.lanes |= e, l = l.alternate, l !== null && (l.lanes |= e);
  }
  function qi(l, t, a, e) {
    return fu(l, t, a, e), su(l);
  }
  function qa(l, t) {
    return fu(l, null, null, t), su(l);
  }
  function Ms(l, t, a) {
    l.lanes |= a;
    var e = l.alternate;
    e !== null && (e.lanes |= a);
    for (var n = !1, u = l.return; u !== null; )
      u.childLanes |= a, e = u.alternate, e !== null && (e.childLanes |= a), u.tag === 22 && (l = u.stateNode, l === null || l._visibility & 1 || (n = !0)), l = u, u = u.return;
    return l.tag === 3 ? (u = l.stateNode, n && t !== null && (n = 31 - ht(a), l = u.hiddenUpdates, e = l[n], e === null ? l[n] = [t] : e.push(t), t.lane = a | 536870912), u) : null;
  }
  function su(l) {
    if (50 < zn)
      throw zn = 0, kc = null, Error(r(185));
    for (var t = l.return; t !== null; )
      l = t, t = l.return;
    return l.tag === 3 ? l.stateNode : null;
  }
  var me = {};
  function ch(l, t, a, e) {
    this.tag = l, this.key = a, this.sibling = this.child = this.return = this.stateNode = this.type = this.elementType = null, this.index = 0, this.refCleanup = this.ref = null, this.pendingProps = t, this.dependencies = this.memoizedState = this.updateQueue = this.memoizedProps = null, this.mode = e, this.subtreeFlags = this.flags = 0, this.deletions = null, this.childLanes = this.lanes = 0, this.alternate = null;
  }
  function vt(l, t, a, e) {
    return new ch(l, t, a, e);
  }
  function Gi(l) {
    return l = l.prototype, !(!l || !l.isReactComponent);
  }
  function Kt(l, t) {
    var a = l.alternate;
    return a === null ? (a = vt(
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
    if (e = l, typeof l == "function") Gi(l) && (i = 1);
    else if (typeof l == "string")
      i = dm(
        l,
        a,
        R.current
      ) ? 26 : l === "html" || l === "head" || l === "body" ? 27 : 5;
    else
      l: switch (l) {
        case Cl:
          return l = vt(31, a, t, n), l.elementType = Cl, l.lanes = u, l;
        case xl:
          return Ga(a.children, n, u, t);
        case Al:
          i = 8, n |= 24;
          break;
        case Bl:
          return l = vt(12, a, t, n | 2), l.elementType = Bl, l.lanes = u, l;
        case Fl:
          return l = vt(13, a, t, n), l.elementType = Fl, l.lanes = u, l;
        case gl:
          return l = vt(19, a, t, n), l.elementType = gl, l.lanes = u, l;
        default:
          if (typeof l == "object" && l !== null)
            switch (l.$$typeof) {
              case Ol:
                i = 10;
                break l;
              case lt:
                i = 9;
                break l;
              case Xl:
                i = 11;
                break l;
              case Q:
                i = 14;
                break l;
              case Yl:
                i = 16, e = null;
                break l;
            }
          i = 29, a = Error(
            r(130, l === null ? "null" : typeof l, "")
          ), e = null;
      }
    return t = vt(i, a, t, n), t.elementType = l, t.type = e, t.lanes = u, t;
  }
  function Ga(l, t, a, e) {
    return l = vt(7, l, e, t), l.lanes = a, l;
  }
  function Xi(l, t, a) {
    return l = vt(6, l, null, t), l.lanes = a, l;
  }
  function js(l) {
    var t = vt(18, null, null, 0);
    return t.stateNode = l, t;
  }
  function Qi(l, t, a) {
    return t = vt(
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
  function Nt(l, t) {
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
  var ve = [], ye = 0, ru = null, nn = 0, zt = [], _t = 0, sa = null, Lt = 1, Bt = "";
  function wt(l, t) {
    ve[ye++] = nn, ve[ye++] = ru, ru = l, nn = t;
  }
  function Hs(l, t, a) {
    zt[_t++] = Lt, zt[_t++] = Bt, zt[_t++] = sa, sa = l;
    var e = Lt;
    l = Bt;
    var n = 32 - ht(e) - 1;
    e &= ~(1 << n), a += 1;
    var u = 32 - ht(t) + n;
    if (30 < u) {
      var i = n - n % 5;
      u = (e & (1 << i) - 1).toString(32), e >>= i, n -= i, Lt = 1 << 32 - ht(t) + n | a << n | e, Bt = u + l;
    } else
      Lt = 1 << u | a << n | e, Bt = l;
  }
  function Zi(l) {
    l.return !== null && (wt(l, 1), Hs(l, 1, 0));
  }
  function Vi(l) {
    for (; l === ru; )
      ru = ve[--ye], ve[ye] = null, nn = ve[--ye], ve[ye] = null;
    for (; l === sa; )
      sa = zt[--_t], zt[_t] = null, Bt = zt[--_t], zt[_t] = null, Lt = zt[--_t], zt[_t] = null;
  }
  function Ls(l, t) {
    zt[_t++] = Lt, zt[_t++] = Bt, zt[_t++] = sa, Lt = t.id, Bt = t.overflow, sa = l;
  }
  var wl = null, bl = null, P = !1, oa = null, Ot = !1, Ki = Error(r(519));
  function ra(l) {
    var t = Error(
      r(
        418,
        1 < arguments.length && arguments[1] !== void 0 && arguments[1] ? "text" : "HTML",
        ""
      )
    );
    throw un(Nt(t, l)), Ki;
  }
  function Bs(l) {
    var t = l.stateNode, a = l.type, e = l.memoizedProps;
    switch (t[Kl] = l, t[ut] = e, a) {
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
        $("invalid", t), If(t, e.value, e.defaultValue, e.children);
    }
    a = e.children, typeof a != "string" && typeof a != "number" && typeof a != "bigint" || t.textContent === "" + a || e.suppressHydrationWarning === !0 || td(t.textContent, a) ? (e.popover != null && ($("beforetoggle", t), $("toggle", t)), e.onScroll != null && $("scroll", t), e.onScrollEnd != null && $("scrollend", t), e.onClick != null && (t.onclick = Zt), t = !0) : t = !1, t || ra(l, !0);
  }
  function Ys(l) {
    for (wl = l.return; wl; )
      switch (wl.tag) {
        case 5:
        case 31:
        case 13:
          Ot = !1;
          return;
        case 27:
        case 3:
          Ot = !0;
          return;
        default:
          wl = wl.return;
      }
  }
  function pe(l) {
    if (l !== wl) return !1;
    if (!P) return Ys(l), P = !0, !1;
    var t = l.tag, a;
    if ((a = t !== 3 && t !== 27) && ((a = t === 5) && (a = l.type, a = !(a !== "form" && a !== "button") || of(l.type, l.memoizedProps)), a = !a), a && bl && ra(l), Ys(l), t === 13) {
      if (l = l.memoizedState, l = l !== null ? l.dehydrated : null, !l) throw Error(r(317));
      bl = od(l);
    } else if (t === 31) {
      if (l = l.memoizedState, l = l !== null ? l.dehydrated : null, !l) throw Error(r(317));
      bl = od(l);
    } else
      t === 27 ? (t = bl, Na(l.type) ? (l = vf, vf = null, bl = l) : bl = t) : bl = wl ? Dt(l.stateNode.nextSibling) : null;
    return !0;
  }
  function Xa() {
    bl = wl = null, P = !1;
  }
  function wi() {
    var l = oa;
    return l !== null && (ot === null ? ot = l : ot.push.apply(
      ot,
      l
    ), oa = null), l;
  }
  function un(l) {
    oa === null ? oa = [l] : oa.push(l);
  }
  var Ji = s(null), Qa = null, Jt = null;
  function da(l, t, a) {
    O(Ji, t._currentValue), t._currentValue = a;
  }
  function kt(l) {
    l._currentValue = Ji.current, A(Ji);
  }
  function ki(l, t, a) {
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
          for (var o = 0; o < t.length; o++)
            if (c.context === t[o]) {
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
        if (i = n.return, i === null) throw Error(r(341));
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
        if (i === null) throw Error(r(387));
        if (i = i.memoizedProps, i !== null) {
          var c = n.type;
          mt(n.pendingProps.value, i.value) || (l !== null ? l.push(c) : l = [c]);
        }
      } else if (n === tl.current) {
        if (i = n.alternate, i === null) throw Error(r(387));
        i.memoizedState.memoizedState !== n.memoizedState.memoizedState && (l !== null ? l.push(jn) : l = [jn]);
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
      if (!mt(
        l.context._currentValue,
        l.memoizedValue
      ))
        return !0;
      l = l.next;
    }
    return !1;
  }
  function Za(l) {
    Qa = l, Jt = null, l = l.dependencies, l !== null && (l.firstContext = null);
  }
  function Jl(l) {
    return qs(Qa, l);
  }
  function hu(l, t) {
    return Qa === null && Za(l), qs(l, t);
  }
  function qs(l, t) {
    var a = t._currentValue;
    if (t = { context: t, memoizedValue: a, next: null }, Jt === null) {
      if (l === null) throw Error(r(308));
      Jt = t, l.dependencies = { lanes: 0, firstContext: t }, l.flags |= 524288;
    } else Jt = Jt.next = t;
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
  function Wi() {
    return {
      controller: new fh(),
      data: /* @__PURE__ */ new Map(),
      refCount: 0
    };
  }
  function cn(l) {
    l.refCount--, l.refCount === 0 && sh(oh, function() {
      l.controller.abort();
    });
  }
  var fn = null, Fi = 0, be = 0, Se = null;
  function rh(l, t) {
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
    return Fi++, t.then(Gs, Gs), t;
  }
  function Gs() {
    if (--Fi === 0 && fn !== null) {
      Se !== null && (Se.status = "fulfilled");
      var l = fn;
      fn = null, be = 0, Se = null;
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
    Nr = tt(), typeof t == "object" && t !== null && typeof t.then == "function" && rh(l, t), Xs !== null && Xs(l, t);
  };
  var Va = s(null);
  function Ii() {
    var l = Va.current;
    return l !== null ? l : yl.pooledCache;
  }
  function mu(l, t) {
    t === null ? O(Va, Va.current) : O(Va, t.pool);
  }
  function Qs() {
    var l = Ii();
    return l === null ? null : { parent: Ul._currentValue, pool: l };
  }
  var Ee = Error(r(460)), Pi = Error(r(474)), vu = Error(r(542)), yu = { then: function() {
  } };
  function Zs(l) {
    return l = l.status, l === "fulfilled" || l === "rejected";
  }
  function Vs(l, t, a) {
    switch (a = l[a], a === void 0 ? l.push(t) : a !== t && (t.then(Zt, Zt), t = a), t.status) {
      case "fulfilled":
        return t.value;
      case "rejected":
        throw l = t.reason, ws(l), l;
      default:
        if (typeof t.status == "string") t.then(Zt, Zt);
        else {
          if (l = yl, l !== null && 100 < l.shellSuspendCounter)
            throw Error(r(482));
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
        throw wa = t, Ee;
    }
  }
  function Ka(l) {
    try {
      var t = l._init;
      return t(l._payload);
    } catch (a) {
      throw a !== null && typeof a == "object" && typeof a.then == "function" ? (wa = a, Ee) : a;
    }
  }
  var wa = null;
  function Ks() {
    if (wa === null) throw Error(r(459));
    var l = wa;
    return wa = null, l;
  }
  function ws(l) {
    if (l === Ee || l === vu)
      throw Error(r(483));
  }
  var xe = null, sn = 0;
  function pu(l) {
    var t = sn;
    return sn += 1, xe === null && (xe = []), Vs(xe, l, t);
  }
  function on(l, t) {
    t = t.props.ref, l.ref = t !== void 0 ? t : null;
  }
  function gu(l, t) {
    throw t.$$typeof === dl ? Error(r(525)) : (l = Object.prototype.toString.call(t), Error(
      r(
        31,
        l === "[object Object]" ? "object with keys {" + Object.keys(t).join(", ") + "}" : l
      )
    ));
  }
  function Js(l) {
    function t(m, d) {
      if (l) {
        var v = m.deletions;
        v === null ? (m.deletions = [d], m.flags |= 16) : v.push(d);
      }
    }
    function a(m, d) {
      if (!l) return null;
      for (; d !== null; )
        t(m, d), d = d.sibling;
      return null;
    }
    function e(m) {
      for (var d = /* @__PURE__ */ new Map(); m !== null; )
        m.key !== null ? d.set(m.key, m) : d.set(m.index, m), m = m.sibling;
      return d;
    }
    function n(m, d) {
      return m = Kt(m, d), m.index = 0, m.sibling = null, m;
    }
    function u(m, d, v) {
      return m.index = v, l ? (v = m.alternate, v !== null ? (v = v.index, v < d ? (m.flags |= 67108866, d) : v) : (m.flags |= 67108866, d)) : (m.flags |= 1048576, d);
    }
    function i(m) {
      return l && m.alternate === null && (m.flags |= 67108866), m;
    }
    function c(m, d, v, T) {
      return d === null || d.tag !== 6 ? (d = Xi(v, m.mode, T), d.return = m, d) : (d = n(d, v), d.return = m, d);
    }
    function o(m, d, v, T) {
      var B = v.type;
      return B === xl ? x(
        m,
        d,
        v.props.children,
        T,
        v.key
      ) : d !== null && (d.elementType === B || typeof B == "object" && B !== null && B.$$typeof === Yl && Ka(B) === d.type) ? (d = n(d, v.props), on(d, v), d.return = m, d) : (d = ou(
        v.type,
        v.key,
        v.props,
        null,
        m.mode,
        T
      ), on(d, v), d.return = m, d);
    }
    function p(m, d, v, T) {
      return d === null || d.tag !== 4 || d.stateNode.containerInfo !== v.containerInfo || d.stateNode.implementation !== v.implementation ? (d = Qi(v, m.mode, T), d.return = m, d) : (d = n(d, v.children || []), d.return = m, d);
    }
    function x(m, d, v, T, B) {
      return d === null || d.tag !== 7 ? (d = Ga(
        v,
        m.mode,
        T,
        B
      ), d.return = m, d) : (d = n(d, v), d.return = m, d);
    }
    function z(m, d, v) {
      if (typeof d == "string" && d !== "" || typeof d == "number" || typeof d == "bigint")
        return d = Xi(
          "" + d,
          m.mode,
          v
        ), d.return = m, d;
      if (typeof d == "object" && d !== null) {
        switch (d.$$typeof) {
          case Ll:
            return v = ou(
              d.type,
              d.key,
              d.props,
              null,
              m.mode,
              v
            ), on(v, d), v.return = m, v;
          case jl:
            return d = Qi(
              d,
              m.mode,
              v
            ), d.return = m, d;
          case Yl:
            return d = Ka(d), z(m, d, v);
        }
        if (Il(d) || pl(d))
          return d = Ga(
            d,
            m.mode,
            v,
            null
          ), d.return = m, d;
        if (typeof d.then == "function")
          return z(m, pu(d), v);
        if (d.$$typeof === Ol)
          return z(
            m,
            hu(m, d),
            v
          );
        gu(m, d);
      }
      return null;
    }
    function g(m, d, v, T) {
      var B = d !== null ? d.key : null;
      if (typeof v == "string" && v !== "" || typeof v == "number" || typeof v == "bigint")
        return B !== null ? null : c(m, d, "" + v, T);
      if (typeof v == "object" && v !== null) {
        switch (v.$$typeof) {
          case Ll:
            return v.key === B ? o(m, d, v, T) : null;
          case jl:
            return v.key === B ? p(m, d, v, T) : null;
          case Yl:
            return v = Ka(v), g(m, d, v, T);
        }
        if (Il(v) || pl(v))
          return B !== null ? null : x(m, d, v, T, null);
        if (typeof v.then == "function")
          return g(
            m,
            d,
            pu(v),
            T
          );
        if (v.$$typeof === Ol)
          return g(
            m,
            d,
            hu(m, v),
            T
          );
        gu(m, v);
      }
      return null;
    }
    function S(m, d, v, T, B) {
      if (typeof T == "string" && T !== "" || typeof T == "number" || typeof T == "bigint")
        return m = m.get(v) || null, c(d, m, "" + T, B);
      if (typeof T == "object" && T !== null) {
        switch (T.$$typeof) {
          case Ll:
            return m = m.get(
              T.key === null ? v : T.key
            ) || null, o(d, m, T, B);
          case jl:
            return m = m.get(
              T.key === null ? v : T.key
            ) || null, p(d, m, T, B);
          case Yl:
            return T = Ka(T), S(
              m,
              d,
              v,
              T,
              B
            );
        }
        if (Il(T) || pl(T))
          return m = m.get(v) || null, x(d, m, T, B, null);
        if (typeof T.then == "function")
          return S(
            m,
            d,
            v,
            pu(T),
            B
          );
        if (T.$$typeof === Ol)
          return S(
            m,
            d,
            v,
            hu(d, T),
            B
          );
        gu(d, T);
      }
      return null;
    }
    function D(m, d, v, T) {
      for (var B = null, el = null, j = d, w = d = 0, I = null; j !== null && w < v.length; w++) {
        j.index > w ? (I = j, j = null) : I = j.sibling;
        var nl = g(
          m,
          j,
          v[w],
          T
        );
        if (nl === null) {
          j === null && (j = I);
          break;
        }
        l && j && nl.alternate === null && t(m, j), d = u(nl, d, w), el === null ? B = nl : el.sibling = nl, el = nl, j = I;
      }
      if (w === v.length)
        return a(m, j), P && wt(m, w), B;
      if (j === null) {
        for (; w < v.length; w++)
          j = z(m, v[w], T), j !== null && (d = u(
            j,
            d,
            w
          ), el === null ? B = j : el.sibling = j, el = j);
        return P && wt(m, w), B;
      }
      for (j = e(j); w < v.length; w++)
        I = S(
          j,
          m,
          w,
          v[w],
          T
        ), I !== null && (l && I.alternate !== null && j.delete(
          I.key === null ? w : I.key
        ), d = u(
          I,
          d,
          w
        ), el === null ? B = I : el.sibling = I, el = I);
      return l && j.forEach(function(Da) {
        return t(m, Da);
      }), P && wt(m, w), B;
    }
    function q(m, d, v, T) {
      if (v == null) throw Error(r(151));
      for (var B = null, el = null, j = d, w = d = 0, I = null, nl = v.next(); j !== null && !nl.done; w++, nl = v.next()) {
        j.index > w ? (I = j, j = null) : I = j.sibling;
        var Da = g(m, j, nl.value, T);
        if (Da === null) {
          j === null && (j = I);
          break;
        }
        l && j && Da.alternate === null && t(m, j), d = u(Da, d, w), el === null ? B = Da : el.sibling = Da, el = Da, j = I;
      }
      if (nl.done)
        return a(m, j), P && wt(m, w), B;
      if (j === null) {
        for (; !nl.done; w++, nl = v.next())
          nl = z(m, nl.value, T), nl !== null && (d = u(nl, d, w), el === null ? B = nl : el.sibling = nl, el = nl);
        return P && wt(m, w), B;
      }
      for (j = e(j); !nl.done; w++, nl = v.next())
        nl = S(j, m, w, nl.value, T), nl !== null && (l && nl.alternate !== null && j.delete(nl.key === null ? w : nl.key), d = u(nl, d, w), el === null ? B = nl : el.sibling = nl, el = nl);
      return l && j.forEach(function(Am) {
        return t(m, Am);
      }), P && wt(m, w), B;
    }
    function vl(m, d, v, T) {
      if (typeof v == "object" && v !== null && v.type === xl && v.key === null && (v = v.props.children), typeof v == "object" && v !== null) {
        switch (v.$$typeof) {
          case Ll:
            l: {
              for (var B = v.key; d !== null; ) {
                if (d.key === B) {
                  if (B = v.type, B === xl) {
                    if (d.tag === 7) {
                      a(
                        m,
                        d.sibling
                      ), T = n(
                        d,
                        v.props.children
                      ), T.return = m, m = T;
                      break l;
                    }
                  } else if (d.elementType === B || typeof B == "object" && B !== null && B.$$typeof === Yl && Ka(B) === d.type) {
                    a(
                      m,
                      d.sibling
                    ), T = n(d, v.props), on(T, v), T.return = m, m = T;
                    break l;
                  }
                  a(m, d);
                  break;
                } else t(m, d);
                d = d.sibling;
              }
              v.type === xl ? (T = Ga(
                v.props.children,
                m.mode,
                T,
                v.key
              ), T.return = m, m = T) : (T = ou(
                v.type,
                v.key,
                v.props,
                null,
                m.mode,
                T
              ), on(T, v), T.return = m, m = T);
            }
            return i(m);
          case jl:
            l: {
              for (B = v.key; d !== null; ) {
                if (d.key === B)
                  if (d.tag === 4 && d.stateNode.containerInfo === v.containerInfo && d.stateNode.implementation === v.implementation) {
                    a(
                      m,
                      d.sibling
                    ), T = n(d, v.children || []), T.return = m, m = T;
                    break l;
                  } else {
                    a(m, d);
                    break;
                  }
                else t(m, d);
                d = d.sibling;
              }
              T = Qi(v, m.mode, T), T.return = m, m = T;
            }
            return i(m);
          case Yl:
            return v = Ka(v), vl(
              m,
              d,
              v,
              T
            );
        }
        if (Il(v))
          return D(
            m,
            d,
            v,
            T
          );
        if (pl(v)) {
          if (B = pl(v), typeof B != "function") throw Error(r(150));
          return v = B.call(v), q(
            m,
            d,
            v,
            T
          );
        }
        if (typeof v.then == "function")
          return vl(
            m,
            d,
            pu(v),
            T
          );
        if (v.$$typeof === Ol)
          return vl(
            m,
            d,
            hu(m, v),
            T
          );
        gu(m, v);
      }
      return typeof v == "string" && v !== "" || typeof v == "number" || typeof v == "bigint" ? (v = "" + v, d !== null && d.tag === 6 ? (a(m, d.sibling), T = n(d, v), T.return = m, m = T) : (a(m, d), T = Xi(v, m.mode, T), T.return = m, m = T), i(m)) : a(m, d);
    }
    return function(m, d, v, T) {
      try {
        sn = 0;
        var B = vl(
          m,
          d,
          v,
          T
        );
        return xe = null, B;
      } catch (j) {
        if (j === Ee || j === vu) throw j;
        var el = vt(29, j, null, m.mode);
        return el.lanes = T, el.return = m, el;
      }
    };
  }
  var Ja = Js(!0), ks = Js(!1), ha = !1;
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
    if (e = e.shared, (cl & 2) !== 0) {
      var n = e.pending;
      return n === null ? t.next = t : (t.next = n.next, n.next = t), e.pending = t, t = su(l), Ms(l, null, a), t;
    }
    return fu(l, e, t, a), su(l);
  }
  function rn(l, t, a) {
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
  function dn() {
    if (ec) {
      var l = Se;
      if (l !== null) throw l;
    }
  }
  function hn(l, t, a, e) {
    ec = !1;
    var n = l.updateQueue;
    ha = !1;
    var u = n.firstBaseUpdate, i = n.lastBaseUpdate, c = n.shared.pending;
    if (c !== null) {
      n.shared.pending = null;
      var o = c, p = o.next;
      o.next = null, i === null ? u = p : i.next = p, i = o;
      var x = l.alternate;
      x !== null && (x = x.updateQueue, c = x.lastBaseUpdate, c !== i && (c === null ? x.firstBaseUpdate = p : c.next = p, x.lastBaseUpdate = o));
    }
    if (u !== null) {
      var z = n.baseState;
      i = 0, x = p = o = null, c = u;
      do {
        var g = c.lane & -536870913, S = g !== c.lane;
        if (S ? (F & g) === g : (e & g) === g) {
          g !== 0 && g === be && (ec = !0), x !== null && (x = x.next = {
            lane: 0,
            tag: c.tag,
            payload: c.payload,
            callback: null,
            next: null
          });
          l: {
            var D = l, q = c;
            g = t;
            var vl = a;
            switch (q.tag) {
              case 1:
                if (D = q.payload, typeof D == "function") {
                  z = D.call(vl, z, g);
                  break l;
                }
                z = D;
                break l;
              case 3:
                D.flags = D.flags & -65537 | 128;
              case 0:
                if (D = q.payload, g = typeof D == "function" ? D.call(vl, z, g) : D, g == null) break l;
                z = C({}, z, g);
                break l;
              case 2:
                ha = !0;
            }
          }
          g = c.callback, g !== null && (l.flags |= 64, S && (l.flags |= 8192), S = n.callbacks, S === null ? n.callbacks = [g] : S.push(g));
        } else
          S = {
            lane: g,
            tag: c.tag,
            payload: c.payload,
            callback: c.callback,
            next: null
          }, x === null ? (p = x = S, o = z) : x = x.next = S, i |= g;
        if (c = c.next, c === null) {
          if (c = n.shared.pending, c === null)
            break;
          S = c, c = S.next, S.next = null, n.lastBaseUpdate = S, n.shared.pending = null;
        }
      } while (!0);
      x === null && (o = z), n.baseState = o, n.firstBaseUpdate = p, n.lastBaseUpdate = x, u === null && (n.shared.lanes = 0), Sa |= i, l.lanes = i, l.memoizedState = z;
    }
  }
  function $s(l, t) {
    if (typeof l != "function")
      throw Error(r(191, l));
    l.call(t);
  }
  function Ws(l, t) {
    var a = l.callbacks;
    if (a !== null)
      for (l.callbacks = null, l = 0; l < a.length; l++)
        $s(a[l], t);
  }
  var Ae = s(null), bu = s(0);
  function Fs(l, t) {
    l = ea, O(bu, l), O(Ae, t), ea = l | t.baseLanes;
  }
  function nc() {
    O(bu, ea), O(Ae, Ae.current);
  }
  function uc() {
    ea = bu.current, A(Ae), A(bu);
  }
  var yt = s(null), Ut = null;
  function ya(l) {
    var t = l.alternate;
    O(zl, zl.current & 1), O(yt, l), Ut === null && (t === null || Ae.current !== null || t.memoizedState !== null) && (Ut = l);
  }
  function ic(l) {
    O(zl, zl.current), O(yt, l), Ut === null && (Ut = l);
  }
  function Is(l) {
    l.tag === 22 ? (O(zl, zl.current), O(yt, l), Ut === null && (Ut = l)) : pa();
  }
  function pa() {
    O(zl, zl.current), O(yt, yt.current);
  }
  function pt(l) {
    A(yt), Ut === l && (Ut = null), A(zl);
  }
  var zl = s(0);
  function Su(l) {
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
  var $t = 0, K = null, hl = null, Dl = null, Eu = !1, Te = !1, ka = !1, xu = 0, mn = 0, Ne = null, hh = 0;
  function Tl() {
    throw Error(r(321));
  }
  function cc(l, t) {
    if (t === null) return !1;
    for (var a = 0; a < t.length && a < l.length; a++)
      if (!mt(l[a], t[a])) return !1;
    return !0;
  }
  function fc(l, t, a, e, n, u) {
    return $t = u, K = t, t.memoizedState = null, t.updateQueue = null, t.lanes = 0, E.H = l === null || l.memoizedState === null ? Lo : Ac, ka = !1, u = a(e, n), ka = !1, Te && (u = lo(
      t,
      a,
      e,
      n
    )), Ps(l), u;
  }
  function Ps(l) {
    E.H = pn;
    var t = hl !== null && hl.next !== null;
    if ($t = 0, Dl = hl = K = null, Eu = !1, mn = 0, Ne = null, t) throw Error(r(300));
    l === null || Ml || (l = l.dependencies, l !== null && du(l) && (Ml = !0));
  }
  function lo(l, t, a, e) {
    K = l;
    var n = 0;
    do {
      if (Te && (Ne = null), mn = 0, Te = !1, 25 <= n) throw Error(r(301));
      if (n += 1, Dl = hl = null, l.updateQueue != null) {
        var u = l.updateQueue;
        u.lastEffect = null, u.events = null, u.stores = null, u.memoCache != null && (u.memoCache.index = 0);
      }
      E.H = Bo, u = t(a, e);
    } while (Te);
    return u;
  }
  function mh() {
    var l = E.H, t = l.useState()[0];
    return t = typeof t.then == "function" ? vn(t) : t, l = l.useState()[0], (hl !== null ? hl.memoizedState : null) !== l && (K.flags |= 1024), t;
  }
  function sc() {
    var l = xu !== 0;
    return xu = 0, l;
  }
  function oc(l, t, a) {
    t.updateQueue = l.updateQueue, t.flags &= -2053, l.lanes &= ~a;
  }
  function rc(l) {
    if (Eu) {
      for (l = l.memoizedState; l !== null; ) {
        var t = l.queue;
        t !== null && (t.pending = null), l = l.next;
      }
      Eu = !1;
    }
    $t = 0, Dl = hl = K = null, Te = !1, mn = xu = 0, Ne = null;
  }
  function at() {
    var l = {
      memoizedState: null,
      baseState: null,
      baseQueue: null,
      queue: null,
      next: null
    };
    return Dl === null ? K.memoizedState = Dl = l : Dl = Dl.next = l, Dl;
  }
  function _l() {
    if (hl === null) {
      var l = K.alternate;
      l = l !== null ? l.memoizedState : null;
    } else l = hl.next;
    var t = Dl === null ? K.memoizedState : Dl.next;
    if (t !== null)
      Dl = t, hl = l;
    else {
      if (l === null)
        throw K.alternate === null ? Error(r(467)) : Error(r(310));
      hl = l, l = {
        memoizedState: hl.memoizedState,
        baseState: hl.baseState,
        baseQueue: hl.baseQueue,
        queue: hl.queue,
        next: null
      }, Dl === null ? K.memoizedState = Dl = l : Dl = Dl.next = l;
    }
    return Dl;
  }
  function Au() {
    return { lastEffect: null, events: null, stores: null, memoCache: null };
  }
  function vn(l) {
    var t = mn;
    return mn += 1, Ne === null && (Ne = []), l = Vs(Ne, l, t), t = K, (Dl === null ? t.memoizedState : Dl.next) === null && (t = t.alternate, E.H = t === null || t.memoizedState === null ? Lo : Ac), l;
  }
  function Tu(l) {
    if (l !== null && typeof l == "object") {
      if (typeof l.then == "function") return vn(l);
      if (l.$$typeof === Ol) return Jl(l);
    }
    throw Error(r(438, String(l)));
  }
  function dc(l) {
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
    if (t == null && (t = { data: [], index: 0 }), a === null && (a = Au(), K.updateQueue = a), a.memoCache = t, a = t.data[t.index], a === void 0)
      for (a = t.data[t.index] = Array(l), e = 0; e < l; e++)
        a[e] = Ql;
    return t.index++, a;
  }
  function Wt(l, t) {
    return typeof t == "function" ? t(l) : t;
  }
  function Nu(l) {
    var t = _l();
    return hc(t, hl, l);
  }
  function hc(l, t, a) {
    var e = l.queue;
    if (e === null) throw Error(r(311));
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
      var c = i = null, o = null, p = t, x = !1;
      do {
        var z = p.lane & -536870913;
        if (z !== p.lane ? (F & z) === z : ($t & z) === z) {
          var g = p.revertLane;
          if (g === 0)
            o !== null && (o = o.next = {
              lane: 0,
              revertLane: 0,
              gesture: null,
              action: p.action,
              hasEagerState: p.hasEagerState,
              eagerState: p.eagerState,
              next: null
            }), z === be && (x = !0);
          else if (($t & g) === g) {
            p = p.next, g === be && (x = !0);
            continue;
          } else
            z = {
              lane: 0,
              revertLane: p.revertLane,
              gesture: null,
              action: p.action,
              hasEagerState: p.hasEagerState,
              eagerState: p.eagerState,
              next: null
            }, o === null ? (c = o = z, i = u) : o = o.next = z, K.lanes |= g, Sa |= g;
          z = p.action, ka && a(u, z), u = p.hasEagerState ? p.eagerState : a(u, z);
        } else
          g = {
            lane: z,
            revertLane: p.revertLane,
            gesture: p.gesture,
            action: p.action,
            hasEagerState: p.hasEagerState,
            eagerState: p.eagerState,
            next: null
          }, o === null ? (c = o = g, i = u) : o = o.next = g, K.lanes |= z, Sa |= z;
        p = p.next;
      } while (p !== null && p !== t);
      if (o === null ? i = u : o.next = c, !mt(u, l.memoizedState) && (Ml = !0, x && (a = Se, a !== null)))
        throw a;
      l.memoizedState = u, l.baseState = i, l.baseQueue = o, e.lastRenderedState = u;
    }
    return n === null && (e.lanes = 0), [l.memoizedState, e.dispatch];
  }
  function mc(l) {
    var t = _l(), a = t.queue;
    if (a === null) throw Error(r(311));
    a.lastRenderedReducer = l;
    var e = a.dispatch, n = a.pending, u = t.memoizedState;
    if (n !== null) {
      a.pending = null;
      var i = n = n.next;
      do
        u = l(u, i.action), i = i.next;
      while (i !== n);
      mt(u, t.memoizedState) || (Ml = !0), t.memoizedState = u, t.baseQueue === null && (t.baseState = u), a.lastRenderedState = u;
    }
    return [u, e];
  }
  function to(l, t, a) {
    var e = K, n = _l(), u = P;
    if (u) {
      if (a === void 0) throw Error(r(407));
      a = a();
    } else a = t();
    var i = !mt(
      (hl || n).memoizedState,
      a
    );
    if (i && (n.memoizedState = a, Ml = !0), n = n.queue, pc(no.bind(null, e, n, l), [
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
      ), yl === null) throw Error(r(349));
      u || ($t & 127) !== 0 || ao(e, t, a);
    }
    return a;
  }
  function ao(l, t, a) {
    l.flags |= 16384, l = { getSnapshot: t, value: a }, t = K.updateQueue, t === null ? (t = Au(), K.updateQueue = t, t.stores = [l]) : (a = t.stores, a === null ? t.stores = [l] : a.push(l));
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
      return !mt(l, a);
    } catch {
      return !0;
    }
  }
  function io(l) {
    var t = qa(l, 2);
    t !== null && rt(t, l, 2);
  }
  function vc(l) {
    var t = at();
    if (typeof l == "function") {
      var a = l;
      if (l = a(), ka) {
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
      lastRenderedReducer: Wt,
      lastRenderedState: l
    }, t;
  }
  function co(l, t, a, e) {
    return l.baseState = a, hc(
      l,
      hl,
      typeof e == "function" ? e : Wt
    );
  }
  function vh(l, t, a, e, n) {
    if (Ou(l)) throw Error(r(485));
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
        var c = a(n, e), o = E.S;
        o !== null && o(i, c), so(l, t, c);
      } catch (p) {
        yc(l, t, p);
      } finally {
        u !== null && i.types !== null && (u.types = i.types), E.T = u;
      }
    } else
      try {
        u = a(n, e), so(l, t, u);
      } catch (p) {
        yc(l, t, p);
      }
  }
  function so(l, t, a) {
    a !== null && typeof a == "object" && typeof a.then == "function" ? a.then(
      function(e) {
        oo(l, t, e);
      },
      function(e) {
        return yc(l, t, e);
      }
    ) : oo(l, t, a);
  }
  function oo(l, t, a) {
    t.status = "fulfilled", t.value = a, ro(t), l.state = a, t = l.pending, t !== null && (a = t.next, a === t ? l.pending = null : (a = a.next, t.next = a, fo(l, a)));
  }
  function yc(l, t, a) {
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
    if (P) {
      var a = yl.formState;
      if (a !== null) {
        l: {
          var e = K;
          if (P) {
            if (bl) {
              t: {
                for (var n = bl, u = Ot; n.nodeType !== 8; ) {
                  if (!u) {
                    n = null;
                    break t;
                  }
                  if (n = Dt(
                    n.nextSibling
                  ), n === null) {
                    n = null;
                    break t;
                  }
                }
                u = n.data, n = u === "F!" || u === "F" ? n : null;
              }
              if (n) {
                bl = Dt(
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
    return a = at(), a.memoizedState = a.baseState = t, e = {
      pending: null,
      lanes: 0,
      dispatch: null,
      lastRenderedReducer: ho,
      lastRenderedState: t
    }, a.queue = e, a = jo.bind(
      null,
      K,
      e
    ), e.dispatch = a, e = vc(!1), u = xc.bind(
      null,
      K,
      !1,
      e.queue
    ), e = at(), n = {
      state: t,
      dispatch: null,
      action: l,
      pending: null
    }, e.queue = n, a = vh.bind(
      null,
      K,
      n,
      u,
      a
    ), n.dispatch = a, e.memoizedState = l, [t, a, !1];
  }
  function vo(l) {
    var t = _l();
    return yo(t, hl, l);
  }
  function yo(l, t, a) {
    if (t = hc(
      l,
      t,
      ho
    )[0], l = Nu(Wt)[0], typeof t == "object" && t !== null && typeof t.then == "function")
      try {
        var e = vn(t);
      } catch (i) {
        throw i === Ee ? vu : i;
      }
    else e = t;
    t = _l();
    var n = t.queue, u = n.dispatch;
    return a !== t.memoizedState && (K.flags |= 2048, ze(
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
    var t = _l(), a = hl;
    if (a !== null)
      return yo(t, a, l);
    _l(), t = t.memoizedState, a = _l();
    var e = a.queue.dispatch;
    return a.memoizedState = l, [t, e, !1];
  }
  function ze(l, t, a, e) {
    return l = { tag: l, create: a, deps: e, inst: t, next: null }, t = K.updateQueue, t === null && (t = Au(), K.updateQueue = t), a = t.lastEffect, a === null ? t.lastEffect = l.next = l : (e = a.next, a.next = l, l.next = e, t.lastEffect = l), l;
  }
  function go() {
    return _l().memoizedState;
  }
  function zu(l, t, a, e) {
    var n = at();
    K.flags |= l, n.memoizedState = ze(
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
    hl !== null && e !== null && cc(e, hl.memoizedState.deps) ? n.memoizedState = ze(t, u, a, e) : (K.flags |= l, n.memoizedState = ze(
      1 | t,
      u,
      a,
      e
    ));
  }
  function bo(l, t) {
    zu(8390656, 8, l, t);
  }
  function pc(l, t) {
    _u(2048, 8, l, t);
  }
  function ph(l) {
    K.flags |= 4;
    var t = K.updateQueue;
    if (t === null)
      t = Au(), K.updateQueue = t, t.events = [l];
    else {
      var a = t.events;
      a === null ? t.events = [l] : a.push(l);
    }
  }
  function So(l) {
    var t = _l().memoizedState;
    return ph({ ref: t, nextImpl: l }), function() {
      if ((cl & 2) !== 0) throw Error(r(440));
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
  function gc() {
  }
  function No(l, t) {
    var a = _l();
    t = t === void 0 ? null : t;
    var e = a.memoizedState;
    return t !== null && cc(t, e[1]) ? e[0] : (a.memoizedState = [l, t], l);
  }
  function zo(l, t) {
    var a = _l();
    t = t === void 0 ? null : t;
    var e = a.memoizedState;
    if (t !== null && cc(t, e[1]))
      return e[0];
    if (e = l(), ka) {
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
    return a === void 0 || ($t & 1073741824) !== 0 && (F & 261930) === 0 ? l.memoizedState = t : (l.memoizedState = a, l = _r(), K.lanes |= l, Sa |= l, a);
  }
  function _o(l, t, a, e) {
    return mt(a, t) ? a : Ae.current !== null ? (l = bc(l, a, e), mt(l, t) || (Ml = !0), l) : ($t & 42) === 0 || ($t & 1073741824) !== 0 && (F & 261930) === 0 ? (Ml = !0, l.memoizedState = a) : (l = _r(), K.lanes |= l, Sa |= l, t);
  }
  function Oo(l, t, a, e, n) {
    var u = _.p;
    _.p = u !== 0 && 8 > u ? u : 8;
    var i = E.T, c = {};
    E.T = c, xc(l, !1, t, a);
    try {
      var o = n(), p = E.S;
      if (p !== null && p(c, o), o !== null && typeof o == "object" && typeof o.then == "function") {
        var x = dh(
          o,
          e
        );
        yn(
          l,
          t,
          x,
          St(l)
        );
      } else
        yn(
          l,
          t,
          e,
          St(l)
        );
    } catch (z) {
      yn(
        l,
        t,
        { then: function() {
        }, status: "rejected", reason: z },
        St()
      );
    } finally {
      _.p = u, i !== null && c.types !== null && (i.types = c.types), E.T = i;
    }
  }
  function gh() {
  }
  function Sc(l, t, a, e) {
    if (l.tag !== 5) throw Error(r(476));
    var n = Uo(l).queue;
    Oo(
      l,
      n,
      t,
      Y,
      a === null ? gh : function() {
        return Do(l), a(e);
      }
    );
  }
  function Uo(l) {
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
  function Do(l) {
    var t = Uo(l);
    t.next === null && (t = l.alternate.memoizedState), yn(
      l,
      t.next.queue,
      {},
      St()
    );
  }
  function Ec() {
    return Jl(jn);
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
          var a = St();
          l = ma(a);
          var e = va(t, l, a);
          e !== null && (rt(e, t, a), rn(e, t, a)), t = { cache: Wi() }, l.payload = t;
          return;
      }
      t = t.return;
    }
  }
  function Sh(l, t, a) {
    var e = St();
    a = {
      lane: e,
      revertLane: 0,
      gesture: null,
      action: a,
      hasEagerState: !1,
      eagerState: null,
      next: null
    }, Ou(l) ? Co(t, a) : (a = qi(l, t, a, e), a !== null && (rt(a, l, e), Ho(a, t, e)));
  }
  function jo(l, t, a) {
    var e = St();
    yn(l, t, a, e);
  }
  function yn(l, t, a, e) {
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
            return fu(l, t, n, 0), yl === null && cu(), !1;
        } catch {
        }
      if (a = qi(l, t, n, e), a !== null)
        return rt(a, l, e), Ho(a, t, e), !0;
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
    }, Ou(l)) {
      if (t) throw Error(r(479));
    } else
      t = qi(
        l,
        a,
        e,
        2
      ), t !== null && rt(t, l, 2);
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
  function Ho(l, t, a) {
    if ((a & 4194048) !== 0) {
      var e = t.lanes;
      e &= l.pendingLanes, a |= e, t.lanes = a, qf(l, a);
    }
  }
  var pn = {
    readContext: Jl,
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
  pn.useEffectEvent = Tl;
  var Lo = {
    readContext: Jl,
    use: Tu,
    useCallback: function(l, t) {
      return at().memoizedState = [
        l,
        t === void 0 ? null : t
      ], l;
    },
    useContext: Jl,
    useEffect: bo,
    useImperativeHandle: function(l, t, a) {
      a = a != null ? a.concat([l]) : null, zu(
        4194308,
        4,
        Ao.bind(null, t, l),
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
      var a = at();
      t = t === void 0 ? null : t;
      var e = l();
      if (ka) {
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
      var e = at();
      if (a !== void 0) {
        var n = a(t);
        if (ka) {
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
      }, e.queue = l, l = l.dispatch = Sh.bind(
        null,
        K,
        l
      ), [e.memoizedState, l];
    },
    useRef: function(l) {
      var t = at();
      return l = { current: l }, t.memoizedState = l;
    },
    useState: function(l) {
      l = vc(l);
      var t = l.queue, a = jo.bind(null, K, t);
      return t.dispatch = a, [l.memoizedState, a];
    },
    useDebugValue: gc,
    useDeferredValue: function(l, t) {
      var a = at();
      return bc(a, l, t);
    },
    useTransition: function() {
      var l = vc(!1);
      return l = Oo.bind(
        null,
        K,
        l.queue,
        !0,
        !1
      ), at().memoizedState = l, [!1, l];
    },
    useSyncExternalStore: function(l, t, a) {
      var e = K, n = at();
      if (P) {
        if (a === void 0)
          throw Error(r(407));
        a = a();
      } else {
        if (a = t(), yl === null)
          throw Error(r(349));
        (F & 127) !== 0 || ao(e, t, a);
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
      var l = at(), t = yl.identifierPrefix;
      if (P) {
        var a = Bt, e = Lt;
        a = (e & ~(1 << 32 - ht(e) - 1)).toString(32) + a, t = "_" + t + "R_" + a, a = xu++, 0 < a && (t += "H" + a.toString(32)), t += "_";
      } else
        a = hh++, t = "_" + t + "r_" + a.toString(32) + "_";
      return l.memoizedState = t;
    },
    useHostTransitionStatus: Ec,
    useFormState: mo,
    useActionState: mo,
    useOptimistic: function(l) {
      var t = at();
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
        K,
        !0,
        a
      ), a.dispatch = t, [l, t];
    },
    useMemoCache: dc,
    useCacheRefresh: function() {
      return at().memoizedState = bh.bind(
        null,
        K
      );
    },
    useEffectEvent: function(l) {
      var t = at(), a = { impl: l };
      return t.memoizedState = a, function() {
        if ((cl & 2) !== 0)
          throw Error(r(440));
        return a.impl.apply(void 0, arguments);
      };
    }
  }, Ac = {
    readContext: Jl,
    use: Tu,
    useCallback: No,
    useContext: Jl,
    useEffect: pc,
    useImperativeHandle: To,
    useInsertionEffect: Eo,
    useLayoutEffect: xo,
    useMemo: zo,
    useReducer: Nu,
    useRef: go,
    useState: function() {
      return Nu(Wt);
    },
    useDebugValue: gc,
    useDeferredValue: function(l, t) {
      var a = _l();
      return _o(
        a,
        hl.memoizedState,
        l,
        t
      );
    },
    useTransition: function() {
      var l = Nu(Wt)[0], t = _l().memoizedState;
      return [
        typeof l == "boolean" ? l : vn(l),
        t
      ];
    },
    useSyncExternalStore: to,
    useId: Mo,
    useHostTransitionStatus: Ec,
    useFormState: vo,
    useActionState: vo,
    useOptimistic: function(l, t) {
      var a = _l();
      return co(a, hl, l, t);
    },
    useMemoCache: dc,
    useCacheRefresh: Ro
  };
  Ac.useEffectEvent = So;
  var Bo = {
    readContext: Jl,
    use: Tu,
    useCallback: No,
    useContext: Jl,
    useEffect: pc,
    useImperativeHandle: To,
    useInsertionEffect: Eo,
    useLayoutEffect: xo,
    useMemo: zo,
    useReducer: mc,
    useRef: go,
    useState: function() {
      return mc(Wt);
    },
    useDebugValue: gc,
    useDeferredValue: function(l, t) {
      var a = _l();
      return hl === null ? bc(a, l, t) : _o(
        a,
        hl.memoizedState,
        l,
        t
      );
    },
    useTransition: function() {
      var l = mc(Wt)[0], t = _l().memoizedState;
      return [
        typeof l == "boolean" ? l : vn(l),
        t
      ];
    },
    useSyncExternalStore: to,
    useId: Mo,
    useHostTransitionStatus: Ec,
    useFormState: po,
    useActionState: po,
    useOptimistic: function(l, t) {
      var a = _l();
      return hl !== null ? co(a, hl, l, t) : (a.baseState = l, [l, a.queue.dispatch]);
    },
    useMemoCache: dc,
    useCacheRefresh: Ro
  };
  Bo.useEffectEvent = So;
  function Tc(l, t, a, e) {
    t = l.memoizedState, a = a(e, t), a = a == null ? t : C({}, t, a), l.memoizedState = a, l.lanes === 0 && (l.updateQueue.baseState = a);
  }
  var Nc = {
    enqueueSetState: function(l, t, a) {
      l = l._reactInternals;
      var e = St(), n = ma(e);
      n.payload = t, a != null && (n.callback = a), t = va(l, n, e), t !== null && (rt(t, l, e), rn(t, l, e));
    },
    enqueueReplaceState: function(l, t, a) {
      l = l._reactInternals;
      var e = St(), n = ma(e);
      n.tag = 1, n.payload = t, a != null && (n.callback = a), t = va(l, n, e), t !== null && (rt(t, l, e), rn(t, l, e));
    },
    enqueueForceUpdate: function(l, t) {
      l = l._reactInternals;
      var a = St(), e = ma(a);
      e.tag = 2, t != null && (e.callback = t), t = va(l, e, a), t !== null && (rt(t, l, a), rn(t, l, a));
    }
  };
  function Yo(l, t, a, e, n, u, i) {
    return l = l.stateNode, typeof l.shouldComponentUpdate == "function" ? l.shouldComponentUpdate(e, u, i) : t.prototype && t.prototype.isPureReactComponent ? !an(a, e) || !an(n, u) : !0;
  }
  function qo(l, t, a, e) {
    l = t.state, typeof t.componentWillReceiveProps == "function" && t.componentWillReceiveProps(a, e), typeof t.UNSAFE_componentWillReceiveProps == "function" && t.UNSAFE_componentWillReceiveProps(a, e), t.state !== l && Nc.enqueueReplaceState(t, t.state, null);
  }
  function $a(l, t) {
    var a = t;
    if ("ref" in t) {
      a = {};
      for (var e in t)
        e !== "ref" && (a[e] = t[e]);
    }
    if (l = l.defaultProps) {
      a === t && (a = C({}, a));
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
  function zc(l, t, a) {
    return a = ma(a), a.tag = 3, a.payload = { element: null }, a.callback = function() {
      Uu(l, t);
    }, a;
  }
  function Vo(l) {
    return l = ma(l), l.tag = 3, l;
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
      Zo(t, a, e), typeof n != "function" && (Ea === null ? Ea = /* @__PURE__ */ new Set([this]) : Ea.add(this));
      var c = e.stack;
      this.componentDidCatch(e.value, {
        componentStack: c !== null ? c : ""
      });
    });
  }
  function Eh(l, t, a, e, n) {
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
            return Ut === null ? Xu() : a.alternate === null && Nl === 0 && (Nl = 3), a.flags &= -257, a.flags |= 65536, a.lanes = n, e === yu ? a.flags |= 16384 : (t = a.updateQueue, t === null ? a.updateQueue = /* @__PURE__ */ new Set([e]) : t.add(e), Fc(l, e, n)), !1;
          case 22:
            return a.flags |= 65536, e === yu ? a.flags |= 16384 : (t = a.updateQueue, t === null ? (t = {
              transitions: null,
              markerInstances: null,
              retryQueue: /* @__PURE__ */ new Set([e])
            }, a.updateQueue = t) : (a = t.retryQueue, a === null ? t.retryQueue = /* @__PURE__ */ new Set([e]) : a.add(e)), Fc(l, e, n)), !1;
        }
        throw Error(r(435, a.tag));
      }
      return Fc(l, e, n), Xu(), !1;
    }
    if (P)
      return t = yt.current, t !== null ? ((t.flags & 65536) === 0 && (t.flags |= 256), t.flags |= 65536, t.lanes = n, e !== Ki && (l = Error(r(422), { cause: e }), un(Nt(l, a)))) : (e !== Ki && (t = Error(r(423), {
        cause: e
      }), un(
        Nt(t, a)
      )), l = l.current.alternate, l.flags |= 65536, n &= -n, l.lanes |= n, e = Nt(e, a), n = zc(
        l.stateNode,
        e,
        n
      ), ac(l, n), Nl !== 4 && (Nl = 2)), !1;
    var u = Error(r(520), { cause: e });
    if (u = Nt(u, a), Nn === null ? Nn = [u] : Nn.push(u), Nl !== 4 && (Nl = 2), t === null) return !0;
    e = Nt(e, a), a = t;
    do {
      switch (a.tag) {
        case 3:
          return a.flags |= 65536, l = n & -n, a.lanes |= l, l = zc(a.stateNode, e, l), ac(a, l), !1;
        case 1:
          if (t = a.type, u = a.stateNode, (a.flags & 128) === 0 && (typeof t.getDerivedStateFromError == "function" || u !== null && typeof u.componentDidCatch == "function" && (Ea === null || !Ea.has(u))))
            return a.flags |= 65536, n &= -n, a.lanes |= n, n = Vo(n), Ko(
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
  var _c = Error(r(461)), Ml = !1;
  function kl(l, t, a, e) {
    t.child = l === null ? ks(t, null, a, e) : Ja(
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
    return Za(t), e = fc(
      l,
      t,
      a,
      i,
      u,
      n
    ), c = sc(), l !== null && !Ml ? (oc(l, t, n), Ft(l, t, n)) : (P && c && Zi(t), t.flags |= 1, kl(l, t, e, n), t.child);
  }
  function Jo(l, t, a, e, n) {
    if (l === null) {
      var u = a.type;
      return typeof u == "function" && !Gi(u) && u.defaultProps === void 0 && a.compare === null ? (t.tag = 15, t.type = u, ko(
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
        return Ft(l, t, n);
    }
    return t.flags |= 1, l = Kt(u, e), l.ref = t.ref, l.return = t, t.child = l;
  }
  function ko(l, t, a, e, n) {
    if (l !== null) {
      var u = l.memoizedProps;
      if (an(u, e) && l.ref === t.ref)
        if (Ml = !1, t.pendingProps = e = u, Hc(l, n))
          (l.flags & 131072) !== 0 && (Ml = !0);
        else
          return t.lanes = l.lanes, Ft(l, t, n);
    }
    return Oc(
      l,
      t,
      a,
      e,
      n
    );
  }
  function $o(l, t, a, e) {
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
        t.memoizedState = { baseLanes: 0, cachePool: null }, l !== null && mu(
          t,
          u !== null ? u.cachePool : null
        ), u !== null ? Fs(t, u) : nc(), Is(t);
      else
        return e = t.lanes = 536870912, Wo(
          l,
          t,
          u !== null ? u.baseLanes | a : a,
          a,
          e
        );
    } else
      u !== null ? (mu(t, u.cachePool), Fs(t, u), pa(), t.memoizedState = null) : (l !== null && mu(t, null), nc(), pa());
    return kl(l, t, n, a), t.child;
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
    return u = u === null ? null : { parent: Ul._currentValue, pool: u }, t.memoizedState = {
      baseLanes: a,
      cachePool: u
    }, l !== null && mu(t, null), nc(), Is(t), l !== null && ge(l, t, e, !0), t.childLanes = n, null;
  }
  function Du(l, t) {
    return t = Ru(
      { mode: t.mode, children: t.children },
      l.mode
    ), t.ref = l.ref, l.child = t, t.return = l, t;
  }
  function Fo(l, t, a) {
    return Ja(t, l.child, null, a), l = Du(t, t.pendingProps), l.flags |= 2, pt(t), t.memoizedState = null, l;
  }
  function xh(l, t, a) {
    var e = t.pendingProps, n = (t.flags & 128) !== 0;
    if (t.flags &= -129, l === null) {
      if (P) {
        if (e.mode === "hidden")
          return l = Du(t, e), t.lanes = 536870912, gn(null, l);
        if (ic(t), (l = bl) ? (l = sd(
          l,
          Ot
        ), l = l !== null && l.data === "&" ? l : null, l !== null && (t.memoizedState = {
          dehydrated: l,
          treeContext: sa !== null ? { id: Lt, overflow: Bt } : null,
          retryLane: 536870912,
          hydrationErrors: null
        }, a = js(l), a.return = t, t.child = a, wl = t, bl = null)) : l = null, l === null) throw ra(t);
        return t.lanes = 536870912, null;
      }
      return Du(t, e);
    }
    var u = l.memoizedState;
    if (u !== null) {
      var i = u.dehydrated;
      if (ic(t), n)
        if (t.flags & 256)
          t.flags &= -257, t = Fo(
            l,
            t,
            a
          );
        else if (t.memoizedState !== null)
          t.child = l.child, t.flags |= 128, t = null;
        else throw Error(r(558));
      else if (Ml || ge(l, t, a, !1), n = (a & l.childLanes) !== 0, Ml || n) {
        if (e = yl, e !== null && (i = Gf(e, a), i !== 0 && i !== u.retryLane))
          throw u.retryLane = i, qa(l, i), rt(e, l, i), _c;
        Xu(), t = Fo(
          l,
          t,
          a
        );
      } else
        l = u.treeContext, bl = Dt(i.nextSibling), wl = t, P = !0, oa = null, Ot = !1, l !== null && Ls(t, l), t = Du(t, e), t.flags |= 4096;
      return t;
    }
    return l = Kt(l.child, {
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
        throw Error(r(284));
      (l === null || l.ref !== a) && (t.flags |= 4194816);
    }
  }
  function Oc(l, t, a, e, n) {
    return Za(t), a = fc(
      l,
      t,
      a,
      e,
      void 0,
      n
    ), e = sc(), l !== null && !Ml ? (oc(l, t, n), Ft(l, t, n)) : (P && e && Zi(t), t.flags |= 1, kl(l, t, a, n), t.child);
  }
  function Io(l, t, a, e, n, u) {
    return Za(t), t.updateQueue = null, a = lo(
      t,
      e,
      a,
      n
    ), Ps(l), e = sc(), l !== null && !Ml ? (oc(l, t, u), Ft(l, t, u)) : (P && e && Zi(t), t.flags |= 1, kl(l, t, a, u), t.child);
  }
  function Po(l, t, a, e, n) {
    if (Za(t), t.stateNode === null) {
      var u = me, i = a.contextType;
      typeof i == "object" && i !== null && (u = Jl(i)), u = new a(e, u), t.memoizedState = u.state !== null && u.state !== void 0 ? u.state : null, u.updater = Nc, t.stateNode = u, u._reactInternals = t, u = t.stateNode, u.props = e, u.state = t.memoizedState, u.refs = {}, lc(t), i = a.contextType, u.context = typeof i == "object" && i !== null ? Jl(i) : me, u.state = t.memoizedState, i = a.getDerivedStateFromProps, typeof i == "function" && (Tc(
        t,
        a,
        i,
        e
      ), u.state = t.memoizedState), typeof a.getDerivedStateFromProps == "function" || typeof u.getSnapshotBeforeUpdate == "function" || typeof u.UNSAFE_componentWillMount != "function" && typeof u.componentWillMount != "function" || (i = u.state, typeof u.componentWillMount == "function" && u.componentWillMount(), typeof u.UNSAFE_componentWillMount == "function" && u.UNSAFE_componentWillMount(), i !== u.state && Nc.enqueueReplaceState(u, u.state, null), hn(t, e, u, n), dn(), u.state = t.memoizedState), typeof u.componentDidMount == "function" && (t.flags |= 4194308), e = !0;
    } else if (l === null) {
      u = t.stateNode;
      var c = t.memoizedProps, o = $a(a, c);
      u.props = o;
      var p = u.context, x = a.contextType;
      i = me, typeof x == "object" && x !== null && (i = Jl(x));
      var z = a.getDerivedStateFromProps;
      x = typeof z == "function" || typeof u.getSnapshotBeforeUpdate == "function", c = t.pendingProps !== c, x || typeof u.UNSAFE_componentWillReceiveProps != "function" && typeof u.componentWillReceiveProps != "function" || (c || p !== i) && qo(
        t,
        u,
        e,
        i
      ), ha = !1;
      var g = t.memoizedState;
      u.state = g, hn(t, e, u, n), dn(), p = t.memoizedState, c || g !== p || ha ? (typeof z == "function" && (Tc(
        t,
        a,
        z,
        e
      ), p = t.memoizedState), (o = ha || Yo(
        t,
        a,
        o,
        e,
        g,
        p,
        i
      )) ? (x || typeof u.UNSAFE_componentWillMount != "function" && typeof u.componentWillMount != "function" || (typeof u.componentWillMount == "function" && u.componentWillMount(), typeof u.UNSAFE_componentWillMount == "function" && u.UNSAFE_componentWillMount()), typeof u.componentDidMount == "function" && (t.flags |= 4194308)) : (typeof u.componentDidMount == "function" && (t.flags |= 4194308), t.memoizedProps = e, t.memoizedState = p), u.props = e, u.state = p, u.context = i, e = o) : (typeof u.componentDidMount == "function" && (t.flags |= 4194308), e = !1);
    } else {
      u = t.stateNode, tc(l, t), i = t.memoizedProps, x = $a(a, i), u.props = x, z = t.pendingProps, g = u.context, p = a.contextType, o = me, typeof p == "object" && p !== null && (o = Jl(p)), c = a.getDerivedStateFromProps, (p = typeof c == "function" || typeof u.getSnapshotBeforeUpdate == "function") || typeof u.UNSAFE_componentWillReceiveProps != "function" && typeof u.componentWillReceiveProps != "function" || (i !== z || g !== o) && qo(
        t,
        u,
        e,
        o
      ), ha = !1, g = t.memoizedState, u.state = g, hn(t, e, u, n), dn();
      var S = t.memoizedState;
      i !== z || g !== S || ha || l !== null && l.dependencies !== null && du(l.dependencies) ? (typeof c == "function" && (Tc(
        t,
        a,
        c,
        e
      ), S = t.memoizedState), (x = ha || Yo(
        t,
        a,
        x,
        e,
        g,
        S,
        o
      ) || l !== null && l.dependencies !== null && du(l.dependencies)) ? (p || typeof u.UNSAFE_componentWillUpdate != "function" && typeof u.componentWillUpdate != "function" || (typeof u.componentWillUpdate == "function" && u.componentWillUpdate(e, S, o), typeof u.UNSAFE_componentWillUpdate == "function" && u.UNSAFE_componentWillUpdate(
        e,
        S,
        o
      )), typeof u.componentDidUpdate == "function" && (t.flags |= 4), typeof u.getSnapshotBeforeUpdate == "function" && (t.flags |= 1024)) : (typeof u.componentDidUpdate != "function" || i === l.memoizedProps && g === l.memoizedState || (t.flags |= 4), typeof u.getSnapshotBeforeUpdate != "function" || i === l.memoizedProps && g === l.memoizedState || (t.flags |= 1024), t.memoizedProps = e, t.memoizedState = S), u.props = e, u.state = S, u.context = o, e = x) : (typeof u.componentDidUpdate != "function" || i === l.memoizedProps && g === l.memoizedState || (t.flags |= 4), typeof u.getSnapshotBeforeUpdate != "function" || i === l.memoizedProps && g === l.memoizedState || (t.flags |= 1024), e = !1);
    }
    return u = e, Mu(l, t), e = (t.flags & 128) !== 0, u || e ? (u = t.stateNode, a = e && typeof a.getDerivedStateFromError != "function" ? null : u.render(), t.flags |= 1, l !== null && e ? (t.child = Ja(
      t,
      l.child,
      null,
      n
    ), t.child = Ja(
      t,
      null,
      a,
      n
    )) : kl(l, t, a, n), t.memoizedState = u.state, l = t.child) : l = Ft(
      l,
      t,
      n
    ), l;
  }
  function lr(l, t, a, e) {
    return Xa(), t.flags |= 256, kl(l, t, a, e), t.child;
  }
  var Uc = {
    dehydrated: null,
    treeContext: null,
    retryLane: 0,
    hydrationErrors: null
  };
  function Dc(l) {
    return { baseLanes: l, cachePool: Qs() };
  }
  function Mc(l, t, a) {
    return l = l !== null ? l.childLanes & ~a : 0, t && (l |= bt), l;
  }
  function tr(l, t, a) {
    var e = t.pendingProps, n = !1, u = (t.flags & 128) !== 0, i;
    if ((i = u) || (i = l !== null && l.memoizedState === null ? !1 : (zl.current & 2) !== 0), i && (n = !0, t.flags &= -129), i = (t.flags & 32) !== 0, t.flags &= -33, l === null) {
      if (P) {
        if (n ? ya(t) : pa(), (l = bl) ? (l = sd(
          l,
          Ot
        ), l = l !== null && l.data !== "&" ? l : null, l !== null && (t.memoizedState = {
          dehydrated: l,
          treeContext: sa !== null ? { id: Lt, overflow: Bt } : null,
          retryLane: 536870912,
          hydrationErrors: null
        }, a = js(l), a.return = t, t.child = a, wl = t, bl = null)) : l = null, l === null) throw ra(t);
        return mf(l) ? t.lanes = 32 : t.lanes = 536870912, null;
      }
      var c = e.children;
      return e = e.fallback, n ? (pa(), n = t.mode, c = Ru(
        { mode: "hidden", children: c },
        n
      ), e = Ga(
        e,
        n,
        a,
        null
      ), c.return = t, e.return = t, c.sibling = e, t.child = c, e = t.child, e.memoizedState = Dc(a), e.childLanes = Mc(
        l,
        i,
        a
      ), t.memoizedState = Uc, gn(null, e)) : (ya(t), Rc(t, c));
    }
    var o = l.memoizedState;
    if (o !== null && (c = o.dehydrated, c !== null)) {
      if (u)
        t.flags & 256 ? (ya(t), t.flags &= -257, t = jc(
          l,
          t,
          a
        )) : t.memoizedState !== null ? (pa(), t.child = l.child, t.flags |= 128, t = null) : (pa(), c = e.fallback, n = t.mode, e = Ru(
          { mode: "visible", children: e.children },
          n
        ), c = Ga(
          c,
          n,
          a,
          null
        ), c.flags |= 2, e.return = t, c.return = t, e.sibling = c, t.child = e, Ja(
          t,
          l.child,
          null,
          a
        ), e = t.child, e.memoizedState = Dc(a), e.childLanes = Mc(
          l,
          i,
          a
        ), t.memoizedState = Uc, t = gn(null, e));
      else if (ya(t), mf(c)) {
        if (i = c.nextSibling && c.nextSibling.dataset, i) var p = i.dgst;
        i = p, e = Error(r(419)), e.stack = "", e.digest = i, un({ value: e, source: null, stack: null }), t = jc(
          l,
          t,
          a
        );
      } else if (Ml || ge(l, t, a, !1), i = (a & l.childLanes) !== 0, Ml || i) {
        if (i = yl, i !== null && (e = Gf(i, a), e !== 0 && e !== o.retryLane))
          throw o.retryLane = e, qa(l, e), rt(i, l, e), _c;
        hf(c) || Xu(), t = jc(
          l,
          t,
          a
        );
      } else
        hf(c) ? (t.flags |= 192, t.child = l.child, t = null) : (l = o.treeContext, bl = Dt(
          c.nextSibling
        ), wl = t, P = !0, oa = null, Ot = !1, l !== null && Ls(t, l), t = Rc(
          t,
          e.children
        ), t.flags |= 4096);
      return t;
    }
    return n ? (pa(), c = e.fallback, n = t.mode, o = l.child, p = o.sibling, e = Kt(o, {
      mode: "hidden",
      children: e.children
    }), e.subtreeFlags = o.subtreeFlags & 65011712, p !== null ? c = Kt(
      p,
      c
    ) : (c = Ga(
      c,
      n,
      a,
      null
    ), c.flags |= 2), c.return = t, e.return = t, e.sibling = c, t.child = e, gn(null, e), e = t.child, c = l.child.memoizedState, c === null ? c = Dc(a) : (n = c.cachePool, n !== null ? (o = Ul._currentValue, n = n.parent !== o ? { parent: o, pool: o } : n) : n = Qs(), c = {
      baseLanes: c.baseLanes | a,
      cachePool: n
    }), e.memoizedState = c, e.childLanes = Mc(
      l,
      i,
      a
    ), t.memoizedState = Uc, gn(l.child, e)) : (ya(t), a = l.child, l = a.sibling, a = Kt(a, {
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
    return l = vt(22, l, null, t), l.lanes = 0, l;
  }
  function jc(l, t, a) {
    return Ja(t, l.child, null, a), l = Rc(
      t,
      t.pendingProps.children
    ), l.flags |= 2, t.memoizedState = null, l;
  }
  function ar(l, t, a) {
    l.lanes |= t;
    var e = l.alternate;
    e !== null && (e.lanes |= t), ki(l.return, t, a);
  }
  function Cc(l, t, a, e, n, u) {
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
    var i = zl.current, c = (i & 2) !== 0;
    if (c ? (i = i & 1 | 2, t.flags |= 128) : i &= 1, O(zl, i), kl(l, t, e, a), e = P ? nn : 0, !c && l !== null && (l.flags & 128) !== 0)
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
        a = n, a === null ? (n = t.child, t.child = null) : (n = a.sibling, a.sibling = null), Cc(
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
        Cc(
          t,
          !0,
          a,
          null,
          u,
          e
        );
        break;
      case "together":
        Cc(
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
  function Ft(l, t, a) {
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
      throw Error(r(153));
    if (t.child !== null) {
      for (l = t.child, a = Kt(l, l.pendingProps), t.child = a, a.return = t; l.sibling !== null; )
        l = l.sibling, a = a.sibling = Kt(l, l.pendingProps), a.return = t;
      a.sibling = null;
    }
    return t.child;
  }
  function Hc(l, t) {
    return (l.lanes & t) !== 0 ? !0 : (l = l.dependencies, !!(l !== null && du(l)));
  }
  function Ah(l, t, a) {
    switch (t.tag) {
      case 3:
        Vl(t, t.stateNode.containerInfo), da(t, Ul, l.memoizedState.cache), Xa();
        break;
      case 27:
      case 5:
        Et(t);
        break;
      case 4:
        Vl(t, t.stateNode.containerInfo);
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
          return e.dehydrated !== null ? (ya(t), t.flags |= 128, null) : (a & t.child.childLanes) !== 0 ? tr(l, t, a) : (ya(t), l = Ft(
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
            return er(
              l,
              t,
              a
            );
          t.flags |= 128;
        }
        if (n = t.memoizedState, n !== null && (n.rendering = null, n.tail = null, n.lastEffect = null), O(zl, zl.current), e) break;
        return null;
      case 22:
        return t.lanes = 0, $o(
          l,
          t,
          a,
          t.pendingProps
        );
      case 24:
        da(t, Ul, l.memoizedState.cache);
    }
    return Ft(l, t, a);
  }
  function nr(l, t, a) {
    if (l !== null)
      if (l.memoizedProps !== t.pendingProps)
        Ml = !0;
      else {
        if (!Hc(l, a) && (t.flags & 128) === 0)
          return Ml = !1, Ah(
            l,
            t,
            a
          );
        Ml = (l.flags & 131072) !== 0;
      }
    else
      Ml = !1, P && (t.flags & 1048576) !== 0 && Hs(t, nn, t.index);
    switch (t.lanes = 0, t.tag) {
      case 16:
        l: {
          var e = t.pendingProps;
          if (l = Ka(t.elementType), t.type = l, typeof l == "function")
            Gi(l) ? (e = $a(l, e), t.tag = 1, t = Po(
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
              if (n === Xl) {
                t.tag = 11, t = wo(
                  null,
                  t,
                  l,
                  e,
                  a
                );
                break l;
              } else if (n === Q) {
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
            throw t = nt(l) || l, Error(r(306, t, ""));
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
        return e = t.type, n = $a(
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
          if (Vl(
            t,
            t.stateNode.containerInfo
          ), l === null) throw Error(r(387));
          e = t.pendingProps;
          var u = t.memoizedState;
          n = u.element, tc(l, t), hn(t, e, null, a);
          var i = t.memoizedState;
          if (e = i.cache, da(t, Ul, e), e !== u.cache && $i(
            t,
            [Ul],
            a,
            !0
          ), dn(), e = i.element, u.isDehydrated)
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
              n = Nt(
                Error(r(424)),
                t
              ), un(n), t = lr(
                l,
                t,
                e,
                a
              );
              break l;
            } else
              for (l = t.stateNode.containerInfo, l.nodeType === 9 ? l = l.body : l = l.nodeName === "HTML" ? l.ownerDocument.body : l, bl = Dt(l.firstChild), wl = t, P = !0, oa = null, Ot = !0, a = ks(
                t,
                null,
                e,
                a
              ), t.child = a; a; )
                a.flags = a.flags & -3 | 4096, a = a.sibling;
          else {
            if (Xa(), e === n) {
              t = Ft(
                l,
                t,
                a
              );
              break l;
            }
            kl(l, t, e, a);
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
        )) ? t.memoizedState = a : P || (a = t.type, l = t.pendingProps, e = ku(
          J.current
        ).createElement(a), e[Kl] = t, e[ut] = l, $l(e, a, l), ql(e), t.stateNode = e) : t.memoizedState = vd(
          t.type,
          l.memoizedProps,
          t.pendingProps,
          l.memoizedState
        ), null;
      case 27:
        return Et(t), l === null && P && (e = t.stateNode = dd(
          t.type,
          t.pendingProps,
          J.current
        ), wl = t, Ot = !0, n = bl, Na(t.type) ? (vf = n, bl = Dt(e.firstChild)) : bl = n), kl(
          l,
          t,
          t.pendingProps.children,
          a
        ), Mu(l, t), l === null && (t.flags |= 4194304), t.child;
      case 5:
        return l === null && P && ((n = e = bl) && (e = Ph(
          e,
          t.type,
          t.pendingProps,
          Ot
        ), e !== null ? (t.stateNode = e, wl = t, bl = Dt(e.firstChild), Ot = !1, n = !0) : n = !1), n || ra(t)), Et(t), n = t.type, u = t.pendingProps, i = l !== null ? l.memoizedProps : null, e = u.children, of(n, u) ? e = null : i !== null && of(n, i) && (t.flags |= 32), t.memoizedState !== null && (n = fc(
          l,
          t,
          mh,
          null,
          null,
          a
        ), jn._currentValue = n), Mu(l, t), kl(l, t, e, a), t.child;
      case 6:
        return l === null && P && ((l = a = bl) && (a = lm(
          a,
          t.pendingProps,
          Ot
        ), a !== null ? (t.stateNode = a, wl = t, bl = null, l = !0) : l = !1), l || ra(t)), null;
      case 13:
        return tr(l, t, a);
      case 4:
        return Vl(
          t,
          t.stateNode.containerInfo
        ), e = t.pendingProps, l === null ? t.child = Ja(
          t,
          null,
          e,
          a
        ) : kl(l, t, e, a), t.child;
      case 11:
        return wo(
          l,
          t,
          t.type,
          t.pendingProps,
          a
        );
      case 7:
        return kl(
          l,
          t,
          t.pendingProps,
          a
        ), t.child;
      case 8:
        return kl(
          l,
          t,
          t.pendingProps.children,
          a
        ), t.child;
      case 12:
        return kl(
          l,
          t,
          t.pendingProps.children,
          a
        ), t.child;
      case 10:
        return e = t.pendingProps, da(t, t.type, e.value), kl(l, t, e.children, a), t.child;
      case 9:
        return n = t.type._context, e = t.pendingProps.children, Za(t), n = Jl(n), e = e(n), t.flags |= 1, kl(l, t, e, a), t.child;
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
        return $o(
          l,
          t,
          a,
          t.pendingProps
        );
      case 24:
        return Za(t), e = Jl(Ul), l === null ? (n = Ii(), n === null && (n = yl, u = Wi(), n.pooledCache = u, u.refCount++, u !== null && (n.pooledCacheLanes |= a), n = u), t.memoizedState = { parent: e, cache: n }, lc(t), da(t, Ul, n)) : ((l.lanes & a) !== 0 && (tc(l, t), hn(t, null, null, a), dn()), n = l.memoizedState, u = t.memoizedState, n.parent !== e ? (n = { parent: e, cache: e }, t.memoizedState = n, t.lanes === 0 && (t.memoizedState = t.updateQueue.baseState = n), da(t, Ul, e)) : (e = u.cache, da(t, Ul, e), e !== n.cache && $i(
          t,
          [Ul],
          a,
          !0
        ))), kl(
          l,
          t,
          t.pendingProps.children,
          a
        ), t.child;
      case 29:
        throw t.pendingProps;
    }
    throw Error(r(156, t.tag));
  }
  function It(l) {
    l.flags |= 4;
  }
  function Lc(l, t, a, e, n) {
    if ((t = (l.mode & 32) !== 0) && (t = !1), t) {
      if (l.flags |= 16777216, (n & 335544128) === n)
        if (l.stateNode.complete) l.flags |= 8192;
        else if (Mr()) l.flags |= 8192;
        else
          throw wa = yu, Pi;
    } else l.flags &= -16777217;
  }
  function ur(l, t) {
    if (t.type !== "stylesheet" || (t.state.loading & 4) !== 0)
      l.flags &= -16777217;
    else if (l.flags |= 16777216, !Sd(t))
      if (Mr()) l.flags |= 8192;
      else
        throw wa = yu, Pi;
  }
  function ju(l, t) {
    t !== null && (l.flags |= 4), l.flags & 16384 && (t = l.tag !== 22 ? Bf() : 536870912, l.lanes |= t, De |= t);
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
  function Sl(l) {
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
        return Sl(t), null;
      case 1:
        return Sl(t), null;
      case 3:
        return a = t.stateNode, e = null, l !== null && (e = l.memoizedState.cache), t.memoizedState.cache !== e && (t.flags |= 2048), kt(Ul), fl(), a.pendingContext && (a.context = a.pendingContext, a.pendingContext = null), (l === null || l.child === null) && (pe(t) ? It(t) : l === null || l.memoizedState.isDehydrated && (t.flags & 256) === 0 || (t.flags |= 1024, wi())), Sl(t), null;
      case 26:
        var n = t.type, u = t.memoizedState;
        return l === null ? (It(t), u !== null ? (Sl(t), ur(t, u)) : (Sl(t), Lc(
          t,
          n,
          null,
          e,
          a
        ))) : u ? u !== l.memoizedState ? (It(t), Sl(t), ur(t, u)) : (Sl(t), t.flags &= -16777217) : (l = l.memoizedProps, l !== e && It(t), Sl(t), Lc(
          t,
          n,
          l,
          e,
          a
        )), null;
      case 27:
        if (Ma(t), a = J.current, n = t.type, l !== null && t.stateNode != null)
          l.memoizedProps !== e && It(t);
        else {
          if (!e) {
            if (t.stateNode === null)
              throw Error(r(166));
            return Sl(t), null;
          }
          l = R.current, pe(t) ? Bs(t) : (l = dd(n, e, a), t.stateNode = l, It(t));
        }
        return Sl(t), null;
      case 5:
        if (Ma(t), n = t.type, l !== null && t.stateNode != null)
          l.memoizedProps !== e && It(t);
        else {
          if (!e) {
            if (t.stateNode === null)
              throw Error(r(166));
            return Sl(t), null;
          }
          if (u = R.current, pe(t))
            Bs(t);
          else {
            var i = ku(
              J.current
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
            u[Kl] = t, u[ut] = e;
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
            l: switch ($l(u, n, e), n) {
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
            e && It(t);
          }
        }
        return Sl(t), Lc(
          t,
          t.type,
          l === null ? null : l.memoizedProps,
          t.pendingProps,
          a
        ), null;
      case 6:
        if (l && t.stateNode != null)
          l.memoizedProps !== e && It(t);
        else {
          if (typeof e != "string" && t.stateNode === null)
            throw Error(r(166));
          if (l = J.current, pe(t)) {
            if (l = t.stateNode, a = t.memoizedProps, e = null, n = wl, n !== null)
              switch (n.tag) {
                case 27:
                case 5:
                  e = n.memoizedProps;
              }
            l[Kl] = t, l = !!(l.nodeValue === a || e !== null && e.suppressHydrationWarning === !0 || td(l.nodeValue, a)), l || ra(t, !0);
          } else
            l = ku(l).createTextNode(
              e
            ), l[Kl] = t, t.stateNode = l;
        }
        return Sl(t), null;
      case 31:
        if (a = t.memoizedState, l === null || l.memoizedState !== null) {
          if (e = pe(t), a !== null) {
            if (l === null) {
              if (!e) throw Error(r(318));
              if (l = t.memoizedState, l = l !== null ? l.dehydrated : null, !l) throw Error(r(557));
              l[Kl] = t;
            } else
              Xa(), (t.flags & 128) === 0 && (t.memoizedState = null), t.flags |= 4;
            Sl(t), l = !1;
          } else
            a = wi(), l !== null && l.memoizedState !== null && (l.memoizedState.hydrationErrors = a), l = !0;
          if (!l)
            return t.flags & 256 ? (pt(t), t) : (pt(t), null);
          if ((t.flags & 128) !== 0)
            throw Error(r(558));
        }
        return Sl(t), null;
      case 13:
        if (e = t.memoizedState, l === null || l.memoizedState !== null && l.memoizedState.dehydrated !== null) {
          if (n = pe(t), e !== null && e.dehydrated !== null) {
            if (l === null) {
              if (!n) throw Error(r(318));
              if (n = t.memoizedState, n = n !== null ? n.dehydrated : null, !n) throw Error(r(317));
              n[Kl] = t;
            } else
              Xa(), (t.flags & 128) === 0 && (t.memoizedState = null), t.flags |= 4;
            Sl(t), n = !1;
          } else
            n = wi(), l !== null && l.memoizedState !== null && (l.memoizedState.hydrationErrors = n), n = !0;
          if (!n)
            return t.flags & 256 ? (pt(t), t) : (pt(t), null);
        }
        return pt(t), (t.flags & 128) !== 0 ? (t.lanes = a, t) : (a = e !== null, l = l !== null && l.memoizedState !== null, a && (e = t.child, n = null, e.alternate !== null && e.alternate.memoizedState !== null && e.alternate.memoizedState.cachePool !== null && (n = e.alternate.memoizedState.cachePool.pool), u = null, e.memoizedState !== null && e.memoizedState.cachePool !== null && (u = e.memoizedState.cachePool.pool), u !== n && (e.flags |= 2048)), a !== l && a && (t.child.flags |= 8192), ju(t, t.updateQueue), Sl(t), null);
      case 4:
        return fl(), l === null && nf(t.stateNode.containerInfo), Sl(t), null;
      case 10:
        return kt(t.type), Sl(t), null;
      case 19:
        if (A(zl), e = t.memoizedState, e === null) return Sl(t), null;
        if (n = (t.flags & 128) !== 0, u = e.rendering, u === null)
          if (n) bn(e, !1);
          else {
            if (Nl !== 0 || l !== null && (l.flags & 128) !== 0)
              for (l = t.child; l !== null; ) {
                if (u = Su(l), u !== null) {
                  for (t.flags |= 128, bn(e, !1), l = u.updateQueue, t.updateQueue = l, ju(t, l), t.subtreeFlags = 0, l = a, a = t.child; a !== null; )
                    Rs(a, l), a = a.sibling;
                  return O(
                    zl,
                    zl.current & 1 | 2
                  ), P && wt(t, e.treeForkCount), t.child;
                }
                l = l.sibling;
              }
            e.tail !== null && tt() > Yu && (t.flags |= 128, n = !0, bn(e, !1), t.lanes = 4194304);
          }
        else {
          if (!n)
            if (l = Su(u), l !== null) {
              if (t.flags |= 128, n = !0, l = l.updateQueue, t.updateQueue = l, ju(t, l), bn(e, !0), e.tail === null && e.tailMode === "hidden" && !u.alternate && !P)
                return Sl(t), null;
            } else
              2 * tt() - e.renderingStartTime > Yu && a !== 536870912 && (t.flags |= 128, n = !0, bn(e, !1), t.lanes = 4194304);
          e.isBackwards ? (u.sibling = t.child, t.child = u) : (l = e.last, l !== null ? l.sibling = u : t.child = u, e.last = u);
        }
        return e.tail !== null ? (l = e.tail, e.rendering = l, e.tail = l.sibling, e.renderingStartTime = tt(), l.sibling = null, a = zl.current, O(
          zl,
          n ? a & 1 | 2 : a & 1
        ), P && wt(t, e.treeForkCount), l) : (Sl(t), null);
      case 22:
      case 23:
        return pt(t), uc(), e = t.memoizedState !== null, l !== null ? l.memoizedState !== null !== e && (t.flags |= 8192) : e && (t.flags |= 8192), e ? (a & 536870912) !== 0 && (t.flags & 128) === 0 && (Sl(t), t.subtreeFlags & 6 && (t.flags |= 8192)) : Sl(t), a = t.updateQueue, a !== null && ju(t, a.retryQueue), a = null, l !== null && l.memoizedState !== null && l.memoizedState.cachePool !== null && (a = l.memoizedState.cachePool.pool), e = null, t.memoizedState !== null && t.memoizedState.cachePool !== null && (e = t.memoizedState.cachePool.pool), e !== a && (t.flags |= 2048), l !== null && A(Va), null;
      case 24:
        return a = null, l !== null && (a = l.memoizedState.cache), t.memoizedState.cache !== a && (t.flags |= 2048), kt(Ul), Sl(t), null;
      case 25:
        return null;
      case 30:
        return null;
    }
    throw Error(r(156, t.tag));
  }
  function Nh(l, t) {
    switch (Vi(t), t.tag) {
      case 1:
        return l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 3:
        return kt(Ul), fl(), l = t.flags, (l & 65536) !== 0 && (l & 128) === 0 ? (t.flags = l & -65537 | 128, t) : null;
      case 26:
      case 27:
      case 5:
        return Ma(t), null;
      case 31:
        if (t.memoizedState !== null) {
          if (pt(t), t.alternate === null)
            throw Error(r(340));
          Xa();
        }
        return l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 13:
        if (pt(t), l = t.memoizedState, l !== null && l.dehydrated !== null) {
          if (t.alternate === null)
            throw Error(r(340));
          Xa();
        }
        return l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 19:
        return A(zl), null;
      case 4:
        return fl(), null;
      case 10:
        return kt(t.type), null;
      case 22:
      case 23:
        return pt(t), uc(), l !== null && A(Va), l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 24:
        return kt(Ul), null;
      case 25:
        return null;
      default:
        return null;
    }
  }
  function ir(l, t) {
    switch (Vi(t), t.tag) {
      case 3:
        kt(Ul), fl();
        break;
      case 26:
      case 27:
      case 5:
        Ma(t);
        break;
      case 4:
        fl();
        break;
      case 31:
        t.memoizedState !== null && pt(t);
        break;
      case 13:
        pt(t);
        break;
      case 19:
        A(zl);
        break;
      case 10:
        kt(t.type);
        break;
      case 22:
      case 23:
        pt(t), uc(), l !== null && A(Va);
        break;
      case 24:
        kt(Ul);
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
      ol(t, t.return, c);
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
              var o = a, p = c;
              try {
                p();
              } catch (x) {
                ol(
                  n,
                  o,
                  x
                );
              }
            }
          }
          e = e.next;
        } while (e !== u);
      }
    } catch (x) {
      ol(t, t.return, x);
    }
  }
  function cr(l) {
    var t = l.updateQueue;
    if (t !== null) {
      var a = l.stateNode;
      try {
        Ws(t, a);
      } catch (e) {
        ol(l, l.return, e);
      }
    }
  }
  function fr(l, t, a) {
    a.props = $a(
      l.type,
      l.memoizedProps
    ), a.state = l.memoizedState;
    try {
      a.componentWillUnmount();
    } catch (e) {
      ol(l, t, e);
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
      ol(l, t, n);
    }
  }
  function Yt(l, t) {
    var a = l.ref, e = l.refCleanup;
    if (a !== null)
      if (typeof e == "function")
        try {
          e();
        } catch (n) {
          ol(l, t, n);
        } finally {
          l.refCleanup = null, l = l.alternate, l != null && (l.refCleanup = null);
        }
      else if (typeof a == "function")
        try {
          a(null);
        } catch (n) {
          ol(l, t, n);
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
      ol(l, l.return, n);
    }
  }
  function Bc(l, t, a) {
    try {
      var e = l.stateNode;
      Jh(e, l.type, a, t), e[ut] = t;
    } catch (n) {
      ol(l, l.return, n);
    }
  }
  function or(l) {
    return l.tag === 5 || l.tag === 3 || l.tag === 26 || l.tag === 27 && Na(l.type) || l.tag === 4;
  }
  function Yc(l) {
    l: for (; ; ) {
      for (; l.sibling === null; ) {
        if (l.return === null || or(l.return)) return null;
        l = l.return;
      }
      for (l.sibling.return = l.return, l = l.sibling; l.tag !== 5 && l.tag !== 6 && l.tag !== 18; ) {
        if (l.tag === 27 && Na(l.type) || l.flags & 2 || l.child === null || l.tag === 4) continue l;
        l.child.return = l, l = l.child;
      }
      if (!(l.flags & 2)) return l.stateNode;
    }
  }
  function qc(l, t, a) {
    var e = l.tag;
    if (e === 5 || e === 6)
      l = l.stateNode, t ? (a.nodeType === 9 ? a.body : a.nodeName === "HTML" ? a.ownerDocument.body : a).insertBefore(l, t) : (t = a.nodeType === 9 ? a.body : a.nodeName === "HTML" ? a.ownerDocument.body : a, t.appendChild(l), a = a._reactRootContainer, a != null || t.onclick !== null || (t.onclick = Zt));
    else if (e !== 4 && (e === 27 && Na(l.type) && (a = l.stateNode, t = null), l = l.child, l !== null))
      for (qc(l, t, a), l = l.sibling; l !== null; )
        qc(l, t, a), l = l.sibling;
  }
  function Cu(l, t, a) {
    var e = l.tag;
    if (e === 5 || e === 6)
      l = l.stateNode, t ? a.insertBefore(l, t) : a.appendChild(l);
    else if (e !== 4 && (e === 27 && Na(l.type) && (a = l.stateNode), l = l.child, l !== null))
      for (Cu(l, t, a), l = l.sibling; l !== null; )
        Cu(l, t, a), l = l.sibling;
  }
  function rr(l) {
    var t = l.stateNode, a = l.memoizedProps;
    try {
      for (var e = l.type, n = t.attributes; n.length; )
        t.removeAttributeNode(n[0]);
      $l(t, e, a), t[Kl] = l, t[ut] = a;
    } catch (u) {
      ol(l, l.return, u);
    }
  }
  var Pt = !1, Rl = !1, Gc = !1, dr = typeof WeakSet == "function" ? WeakSet : Set, Gl = null;
  function zh(l, t) {
    if (l = l.containerInfo, ff = ti, l = As(l), ji(l)) {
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
            var i = 0, c = -1, o = -1, p = 0, x = 0, z = l, g = null;
            t: for (; ; ) {
              for (var S; z !== a || n !== 0 && z.nodeType !== 3 || (c = i + n), z !== u || e !== 0 && z.nodeType !== 3 || (o = i + e), z.nodeType === 3 && (i += z.nodeValue.length), (S = z.firstChild) !== null; )
                g = z, z = S;
              for (; ; ) {
                if (z === l) break t;
                if (g === a && ++p === n && (c = i), g === u && ++x === e && (o = i), (S = z.nextSibling) !== null) break;
                z = g, g = z.parentNode;
              }
              z = S;
            }
            a = c === -1 || o === -1 ? null : { start: c, end: o };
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
                  var D = $a(
                    a.type,
                    n
                  );
                  l = e.getSnapshotBeforeUpdate(
                    D,
                    u
                  ), e.__reactInternalSnapshotBeforeUpdate = l;
                } catch (q) {
                  ol(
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
              if ((l & 1024) !== 0) throw Error(r(163));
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
        ta(l, a), e & 4 && Sn(5, a);
        break;
      case 1:
        if (ta(l, a), e & 4)
          if (l = a.stateNode, t === null)
            try {
              l.componentDidMount();
            } catch (i) {
              ol(a, a.return, i);
            }
          else {
            var n = $a(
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
              ol(
                a,
                a.return,
                i
              );
            }
          }
        e & 64 && cr(a), e & 512 && En(a, a.return);
        break;
      case 3:
        if (ta(l, a), e & 64 && (l = a.updateQueue, l !== null)) {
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
            ol(a, a.return, i);
          }
        }
        break;
      case 27:
        t === null && e & 4 && rr(a);
      case 26:
      case 5:
        ta(l, a), t === null && e & 4 && sr(a), e & 512 && En(a, a.return);
        break;
      case 12:
        ta(l, a);
        break;
      case 31:
        ta(l, a), e & 4 && yr(l, a);
        break;
      case 13:
        ta(l, a), e & 4 && pr(l, a), e & 64 && (l = a.memoizedState, l !== null && (l = l.dehydrated, l !== null && (a = Hh.bind(
          null,
          a
        ), tm(l, a))));
        break;
      case 22:
        if (e = a.memoizedState !== null || Pt, !e) {
          t = t !== null && t.memoizedState !== null || Rl, n = Pt;
          var u = Rl;
          Pt = e, (Rl = t) && !u ? aa(
            l,
            a,
            (a.subtreeFlags & 8772) !== 0
          ) : ta(l, a), Pt = n, Rl = u;
        }
        break;
      case 30:
        break;
      default:
        ta(l, a);
    }
  }
  function mr(l) {
    var t = l.alternate;
    t !== null && (l.alternate = null, mr(t)), l.child = null, l.deletions = null, l.sibling = null, l.tag === 5 && (t = l.stateNode, t !== null && yi(t)), l.stateNode = null, l.return = null, l.dependencies = null, l.memoizedProps = null, l.memoizedState = null, l.pendingProps = null, l.stateNode = null, l.updateQueue = null;
  }
  var El = null, ct = !1;
  function la(l, t, a) {
    for (a = a.child; a !== null; )
      vr(l, t, a), a = a.sibling;
  }
  function vr(l, t, a) {
    if (dt && typeof dt.onCommitFiberUnmount == "function")
      try {
        dt.onCommitFiberUnmount(Ve, a);
      } catch {
      }
    switch (a.tag) {
      case 26:
        Rl || Yt(a, t), la(
          l,
          t,
          a
        ), a.memoizedState ? a.memoizedState.count-- : a.stateNode && (a = a.stateNode, a.parentNode.removeChild(a));
        break;
      case 27:
        Rl || Yt(a, t);
        var e = El, n = ct;
        Na(a.type) && (El = a.stateNode, ct = !1), la(
          l,
          t,
          a
        ), Dn(a.stateNode), El = e, ct = n;
        break;
      case 5:
        Rl || Yt(a, t);
      case 6:
        if (e = El, n = ct, El = null, la(
          l,
          t,
          a
        ), El = e, ct = n, El !== null)
          if (ct)
            try {
              (El.nodeType === 9 ? El.body : El.nodeName === "HTML" ? El.ownerDocument.body : El).removeChild(a.stateNode);
            } catch (u) {
              ol(
                a,
                t,
                u
              );
            }
          else
            try {
              El.removeChild(a.stateNode);
            } catch (u) {
              ol(
                a,
                t,
                u
              );
            }
        break;
      case 18:
        El !== null && (ct ? (l = El, cd(
          l.nodeType === 9 ? l.body : l.nodeName === "HTML" ? l.ownerDocument.body : l,
          a.stateNode
        ), Ye(l)) : cd(El, a.stateNode));
        break;
      case 4:
        e = El, n = ct, El = a.stateNode.containerInfo, ct = !0, la(
          l,
          t,
          a
        ), El = e, ct = n;
        break;
      case 0:
      case 11:
      case 14:
      case 15:
        ga(2, a, t), Rl || ga(4, a, t), la(
          l,
          t,
          a
        );
        break;
      case 1:
        Rl || (Yt(a, t), e = a.stateNode, typeof e.componentWillUnmount == "function" && fr(
          a,
          t,
          e
        )), la(
          l,
          t,
          a
        );
        break;
      case 21:
        la(
          l,
          t,
          a
        );
        break;
      case 22:
        Rl = (e = Rl) || a.memoizedState !== null, la(
          l,
          t,
          a
        ), Rl = e;
        break;
      default:
        la(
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
        Ye(l);
      } catch (a) {
        ol(t, t.return, a);
      }
    }
  }
  function pr(l, t) {
    if (t.memoizedState === null && (l = t.alternate, l !== null && (l = l.memoizedState, l !== null && (l = l.dehydrated, l !== null))))
      try {
        Ye(l);
      } catch (a) {
        ol(t, t.return, a);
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
        throw Error(r(435, l.tag));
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
  function ft(l, t) {
    var a = t.deletions;
    if (a !== null)
      for (var e = 0; e < a.length; e++) {
        var n = a[e], u = l, i = t, c = i;
        l: for (; c !== null; ) {
          switch (c.tag) {
            case 27:
              if (Na(c.type)) {
                El = c.stateNode, ct = !1;
                break l;
              }
              break;
            case 5:
              El = c.stateNode, ct = !1;
              break l;
            case 3:
            case 4:
              El = c.stateNode.containerInfo, ct = !0;
              break l;
          }
          c = c.return;
        }
        if (El === null) throw Error(r(160));
        vr(u, i, n), El = null, ct = !1, u = n.alternate, u !== null && (u.return = null), n.return = null;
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
        ft(t, l), st(l), e & 4 && (ga(3, l, l.return), Sn(3, l), ga(5, l, l.return));
        break;
      case 1:
        ft(t, l), st(l), e & 512 && (Rl || a === null || Yt(a, a.return)), e & 64 && Pt && (l = l.updateQueue, l !== null && (e = l.callbacks, e !== null && (a = l.shared.hiddenCallbacks, l.shared.hiddenCallbacks = a === null ? e : a.concat(e))));
        break;
      case 26:
        var n = Ct;
        if (ft(t, l), st(l), e & 512 && (Rl || a === null || Yt(a, a.return)), e & 4) {
          var u = a !== null ? a.memoizedState : null;
          if (e = l.memoizedState, a === null)
            if (e === null)
              if (l.stateNode === null) {
                l: {
                  e = l.type, a = l.memoizedProps, n = n.ownerDocument || n;
                  t: switch (e) {
                    case "title":
                      u = n.getElementsByTagName("title")[0], (!u || u[Je] || u[Kl] || u.namespaceURI === "http://www.w3.org/2000/svg" || u.hasAttribute("itemprop")) && (u = n.createElement(e), n.head.insertBefore(
                        u,
                        n.querySelector("head > title")
                      )), $l(u, e, a), u[Kl] = l, ql(u), e = u;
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
                      u = n.createElement(e), $l(u, e, a), n.head.appendChild(u);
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
                      u = n.createElement(e), $l(u, e, a), n.head.appendChild(u);
                      break;
                    default:
                      throw Error(r(468, e));
                  }
                  u[Kl] = l, ql(u), e = u;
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
            )) : e === null && l.stateNode !== null && Bc(
              l,
              l.memoizedProps,
              a.memoizedProps
            );
        }
        break;
      case 27:
        ft(t, l), st(l), e & 512 && (Rl || a === null || Yt(a, a.return)), a !== null && e & 4 && Bc(
          l,
          l.memoizedProps,
          a.memoizedProps
        );
        break;
      case 5:
        if (ft(t, l), st(l), e & 512 && (Rl || a === null || Yt(a, a.return)), l.flags & 32) {
          n = l.stateNode;
          try {
            ce(n, "");
          } catch (D) {
            ol(l, l.return, D);
          }
        }
        e & 4 && l.stateNode != null && (n = l.memoizedProps, Bc(
          l,
          n,
          a !== null ? a.memoizedProps : n
        )), e & 1024 && (Gc = !0);
        break;
      case 6:
        if (ft(t, l), st(l), e & 4) {
          if (l.stateNode === null)
            throw Error(r(162));
          e = l.memoizedProps, a = l.stateNode;
          try {
            a.nodeValue = e;
          } catch (D) {
            ol(l, l.return, D);
          }
        }
        break;
      case 3:
        if (Fu = null, n = Ct, Ct = $u(t.containerInfo), ft(t, l), Ct = n, st(l), e & 4 && a !== null && a.memoizedState.isDehydrated)
          try {
            Ye(t.containerInfo);
          } catch (D) {
            ol(l, l.return, D);
          }
        Gc && (Gc = !1, br(l));
        break;
      case 4:
        e = Ct, Ct = $u(
          l.stateNode.containerInfo
        ), ft(t, l), st(l), Ct = e;
        break;
      case 12:
        ft(t, l), st(l);
        break;
      case 31:
        ft(t, l), st(l), e & 4 && (e = l.updateQueue, e !== null && (l.updateQueue = null, Hu(l, e)));
        break;
      case 13:
        ft(t, l), st(l), l.child.flags & 8192 && l.memoizedState !== null != (a !== null && a.memoizedState !== null) && (Bu = tt()), e & 4 && (e = l.updateQueue, e !== null && (l.updateQueue = null, Hu(l, e)));
        break;
      case 22:
        n = l.memoizedState !== null;
        var o = a !== null && a.memoizedState !== null, p = Pt, x = Rl;
        if (Pt = p || n, Rl = x || o, ft(t, l), Rl = x, Pt = p, st(l), e & 8192)
          l: for (t = l.stateNode, t._visibility = n ? t._visibility & -2 : t._visibility | 1, n && (a === null || o || Pt || Rl || Wa(l)), a = null, t = l; ; ) {
            if (t.tag === 5 || t.tag === 26) {
              if (a === null) {
                o = a = t;
                try {
                  if (u = o.stateNode, n)
                    i = u.style, typeof i.setProperty == "function" ? i.setProperty("display", "none", "important") : i.display = "none";
                  else {
                    c = o.stateNode;
                    var z = o.memoizedProps.style, g = z != null && z.hasOwnProperty("display") ? z.display : null;
                    c.style.display = g == null || typeof g == "boolean" ? "" : ("" + g).trim();
                  }
                } catch (D) {
                  ol(o, o.return, D);
                }
              }
            } else if (t.tag === 6) {
              if (a === null) {
                o = t;
                try {
                  o.stateNode.nodeValue = n ? "" : o.memoizedProps;
                } catch (D) {
                  ol(o, o.return, D);
                }
              }
            } else if (t.tag === 18) {
              if (a === null) {
                o = t;
                try {
                  var S = o.stateNode;
                  n ? fd(S, !0) : fd(o.stateNode, !1);
                } catch (D) {
                  ol(o, o.return, D);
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
        ft(t, l), st(l), e & 4 && (e = l.updateQueue, e !== null && (l.updateQueue = null, Hu(l, e)));
        break;
      case 30:
        break;
      case 21:
        break;
      default:
        ft(t, l), st(l);
    }
  }
  function st(l) {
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
        if (a == null) throw Error(r(160));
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
            var o = a.stateNode.containerInfo, p = Yc(l);
            qc(
              l,
              p,
              o
            );
            break;
          default:
            throw Error(r(161));
        }
      } catch (x) {
        ol(l, l.return, x);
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
  function ta(l, t) {
    if (t.subtreeFlags & 8772)
      for (t = t.child; t !== null; )
        hr(l, t.alternate, t), t = t.sibling;
  }
  function Wa(l) {
    for (l = l.child; l !== null; ) {
      var t = l;
      switch (t.tag) {
        case 0:
        case 11:
        case 14:
        case 15:
          ga(4, t, t.return), Wa(t);
          break;
        case 1:
          Yt(t, t.return);
          var a = t.stateNode;
          typeof a.componentWillUnmount == "function" && fr(
            t,
            t.return,
            a
          ), Wa(t);
          break;
        case 27:
          Dn(t.stateNode);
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
  function aa(l, t, a) {
    for (a = a && (t.subtreeFlags & 8772) !== 0, t = t.child; t !== null; ) {
      var e = t.alternate, n = l, u = t, i = u.flags;
      switch (u.tag) {
        case 0:
        case 11:
        case 15:
          aa(
            n,
            u,
            a
          ), Sn(4, u);
          break;
        case 1:
          if (aa(
            n,
            u,
            a
          ), e = u, n = e.stateNode, typeof n.componentDidMount == "function")
            try {
              n.componentDidMount();
            } catch (p) {
              ol(e, e.return, p);
            }
          if (e = u, n = e.updateQueue, n !== null) {
            var c = e.stateNode;
            try {
              var o = n.shared.hiddenCallbacks;
              if (o !== null)
                for (n.shared.hiddenCallbacks = null, n = 0; n < o.length; n++)
                  $s(o[n], c);
            } catch (p) {
              ol(e, e.return, p);
            }
          }
          a && i & 64 && cr(u), En(u, u.return);
          break;
        case 27:
          rr(u);
        case 26:
        case 5:
          aa(
            n,
            u,
            a
          ), a && e === null && i & 4 && sr(u), En(u, u.return);
          break;
        case 12:
          aa(
            n,
            u,
            a
          );
          break;
        case 31:
          aa(
            n,
            u,
            a
          ), a && i & 4 && yr(n, u);
          break;
        case 13:
          aa(
            n,
            u,
            a
          ), a && i & 4 && pr(n, u);
          break;
        case 22:
          u.memoizedState === null && aa(
            n,
            u,
            a
          ), En(u, u.return);
          break;
        case 30:
          break;
        default:
          aa(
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
          } catch (o) {
            ol(t, t.return, o);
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
        ) : xn(l, t) : u._visibility & 2 ? Ht(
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
      var u = l, i = t, c = a, o = e, p = i.flags;
      switch (i.tag) {
        case 0:
        case 11:
        case 15:
          _e(
            u,
            i,
            c,
            o,
            n
          ), Sn(8, i);
          break;
        case 23:
          break;
        case 22:
          var x = i.stateNode;
          i.memoizedState !== null ? x._visibility & 2 ? _e(
            u,
            i,
            c,
            o,
            n
          ) : xn(
            u,
            i
          ) : (x._visibility |= 2, _e(
            u,
            i,
            c,
            o,
            n
          )), n && p & 2048 && Xc(
            i.alternate,
            i
          );
          break;
        case 24:
          _e(
            u,
            i,
            c,
            o,
            n
          ), n && p & 2048 && Qc(i.alternate, i);
          break;
        default:
          _e(
            u,
            i,
            c,
            o,
            n
          );
      }
      t = t.sibling;
    }
  }
  function xn(l, t) {
    if (t.subtreeFlags & 10256)
      for (t = t.child; t !== null; ) {
        var a = l, e = t, n = e.flags;
        switch (e.tag) {
          case 22:
            xn(a, e), n & 2048 && Xc(
              e.alternate,
              e
            );
            break;
          case 24:
            xn(a, e), n & 2048 && Qc(e.alternate, e);
            break;
          default:
            xn(a, e);
        }
        t = t.sibling;
      }
  }
  var An = 8192;
  function Oe(l, t, a) {
    if (l.subtreeFlags & An)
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
        Oe(
          l,
          t,
          a
        ), l.flags & An && l.memoizedState !== null && hm(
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
        Ct = $u(l.stateNode.containerInfo), Oe(
          l,
          t,
          a
        ), Ct = e;
        break;
      case 22:
        l.memoizedState === null && (e = l.alternate, e !== null && e.memoizedState !== null ? (e = An, An = 16777216, Oe(
          l,
          t,
          a
        ), An = e) : Oe(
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
  function xr(l) {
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
        Tn(l), l.flags & 2048 && ga(9, l, l.return);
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
          ga(8, t, t.return), Lu(t);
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
          cn(a.memoizedState.cache);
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
      var t = Jl(Ul), a = t.data.get(l);
      return a === void 0 && (a = l(), t.data.set(l, a)), a;
    },
    cacheSignal: function() {
      return Jl(Ul).controller.signal;
    }
  }, Uh = typeof WeakMap == "function" ? WeakMap : Map, cl = 0, yl = null, k = null, F = 0, sl = 0, gt = null, ba = !1, Ue = !1, Zc = !1, ea = 0, Nl = 0, Sa = 0, Fa = 0, Vc = 0, bt = 0, De = 0, Nn = null, ot = null, Kc = !1, Bu = 0, Nr = 0, Yu = 1 / 0, qu = null, Ea = null, Hl = 0, xa = null, Me = null, na = 0, wc = 0, Jc = null, zr = null, zn = 0, kc = null;
  function St() {
    return (cl & 2) !== 0 && F !== 0 ? F & -F : E.T !== null ? lf() : Xf();
  }
  function _r() {
    if (bt === 0)
      if ((F & 536870912) === 0 || P) {
        var l = Jn;
        Jn <<= 1, (Jn & 3932160) === 0 && (Jn = 262144), bt = l;
      } else bt = 536870912;
    return l = yt.current, l !== null && (l.flags |= 32), bt;
  }
  function rt(l, t, a) {
    (l === yl && (sl === 2 || sl === 9) || l.cancelPendingCommit !== null) && (Re(l, 0), Aa(
      l,
      F,
      bt,
      !1
    )), we(l, a), ((cl & 2) === 0 || l !== yl) && (l === yl && ((cl & 2) === 0 && (Fa |= a), Nl === 4 && Aa(
      l,
      F,
      bt,
      !1
    )), qt(l));
  }
  function Or(l, t, a) {
    if ((cl & 6) !== 0) throw Error(r(327));
    var e = !a && (t & 127) === 0 && (t & l.expiredLanes) === 0 || Ke(l, t), n = e ? Rh(l, t) : Wc(l, t, !0), u = e;
    do {
      if (n === 0) {
        Ue && !e && Aa(l, t, 0, !1);
        break;
      } else {
        if (a = l.current.alternate, u && !Dh(a)) {
          n = Wc(l, t, !1), u = !1;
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
              var o = c.current.memoizedState.isDehydrated;
              if (o && (Re(c, i).flags |= 256), i = Wc(
                c,
                i,
                !1
              ), i !== 2) {
                if (Zc && !o) {
                  c.errorRecoveryDisabledLanes |= u, Fa |= u, n = 4;
                  break l;
                }
                u = ot, ot = n, u !== null && (ot === null ? ot = u : ot.push.apply(
                  ot,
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
              throw Error(r(345));
            case 4:
              if ((t & 4194048) !== t) break;
            case 6:
              Aa(
                e,
                t,
                bt,
                !ba
              );
              break l;
            case 2:
              ot = null;
              break;
            case 3:
            case 5:
              break;
            default:
              throw Error(r(329));
          }
          if ((t & 62914560) === t && (n = Bu + 300 - tt(), 10 < n)) {
            if (Aa(
              e,
              t,
              bt,
              !ba
            ), $n(e, 0, !0) !== 0) break l;
            na = t, e.timeoutHandle = ud(
              Ur.bind(
                null,
                e,
                a,
                ot,
                qu,
                Kc,
                t,
                bt,
                Fa,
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
          Ur(
            e,
            a,
            ot,
            qu,
            Kc,
            t,
            bt,
            Fa,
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
    qt(l);
  }
  function Ur(l, t, a, e, n, u, i, c, o, p, x, z, g, S) {
    if (l.timeoutHandle = -1, z = t.subtreeFlags, z & 8192 || (z & 16785408) === 16785408) {
      z = {
        stylesheets: null,
        count: 0,
        imgCount: 0,
        imgBytes: 0,
        suspenseyImages: [],
        waitingForImages: !0,
        waitingForViewTransition: !1,
        unsuspend: Zt
      }, Er(
        t,
        u,
        z
      );
      var D = (u & 62914560) === u ? Bu - tt() : (u & 4194048) === u ? Nr - tt() : 0;
      if (D = mm(
        z,
        D
      ), D !== null) {
        na = u, l.cancelPendingCommit = D(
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
            o,
            x,
            z,
            null,
            g,
            S
          )
        ), Aa(l, u, i, !p);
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
      o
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
    t &= ~Vc, t &= ~Fa, l.suspendedLanes |= t, l.pingedLanes &= ~t, e && (l.warmLanes |= t), e = l.expirationTimes;
    for (var n = t; 0 < n; ) {
      var u = 31 - ht(n), i = 1 << u;
      e[u] = -1, n &= ~i;
    }
    a !== 0 && Yf(l, a, t);
  }
  function Gu() {
    return (cl & 6) === 0 ? (_n(0), !1) : !0;
  }
  function $c() {
    if (k !== null) {
      if (sl === 0)
        var l = k.return;
      else
        l = k, Jt = Qa = null, rc(l), xe = null, sn = 0, l = k;
      for (; l !== null; )
        ir(l.alternate, l), l = l.return;
      k = null;
    }
  }
  function Re(l, t) {
    var a = l.timeoutHandle;
    a !== -1 && (l.timeoutHandle = -1, Wh(a)), a = l.cancelPendingCommit, a !== null && (l.cancelPendingCommit = null, a()), na = 0, $c(), yl = l, k = a = Kt(l.current, null), F = t, sl = 0, gt = null, ba = !1, Ue = Ke(l, t), Zc = !1, De = bt = Vc = Fa = Sa = Nl = 0, ot = Nn = null, Kc = !1, (t & 8) !== 0 && (t |= t & 32);
    var e = l.entangledLanes;
    if (e !== 0)
      for (l = l.entanglements, e &= t; 0 < e; ) {
        var n = 31 - ht(e), u = 1 << n;
        t |= l[n], e &= ~u;
      }
    return ea = t, cu(), a;
  }
  function Dr(l, t) {
    K = null, E.H = pn, t === Ee || t === vu ? (t = Ks(), sl = 3) : t === Pi ? (t = Ks(), sl = 4) : sl = t === _c ? 8 : t !== null && typeof t == "object" && typeof t.then == "function" ? 6 : 1, gt = t, k === null && (Nl = 1, Uu(
      l,
      Nt(t, l.current)
    ));
  }
  function Mr() {
    var l = yt.current;
    return l === null ? !0 : (F & 4194048) === F ? Ut === null : (F & 62914560) === F || (F & 536870912) !== 0 ? l === Ut : !1;
  }
  function Rr() {
    var l = E.H;
    return E.H = pn, l === null ? pn : l;
  }
  function jr() {
    var l = E.A;
    return E.A = Oh, l;
  }
  function Xu() {
    Nl = 4, ba || (F & 4194048) !== F && yt.current !== null || (Ue = !0), (Sa & 134217727) === 0 && (Fa & 134217727) === 0 || yl === null || Aa(
      yl,
      F,
      bt,
      !1
    );
  }
  function Wc(l, t, a) {
    var e = cl;
    cl |= 2;
    var n = Rr(), u = jr();
    (yl !== l || F !== t) && (qu = null, Re(l, t)), t = !1;
    var i = Nl;
    l: do
      try {
        if (sl !== 0 && k !== null) {
          var c = k, o = gt;
          switch (sl) {
            case 8:
              $c(), i = 6;
              break l;
            case 3:
            case 2:
            case 9:
            case 6:
              yt.current === null && (t = !0);
              var p = sl;
              if (sl = 0, gt = null, je(l, c, o, p), a && Ue) {
                i = 0;
                break l;
              }
              break;
            default:
              p = sl, sl = 0, gt = null, je(l, c, o, p);
          }
        }
        Mh(), i = Nl;
        break;
      } catch (x) {
        Dr(l, x);
      }
    while (!0);
    return t && l.shellSuspendCounter++, Jt = Qa = null, cl = e, E.H = n, E.A = u, k === null && (yl = null, F = 0, cu()), i;
  }
  function Mh() {
    for (; k !== null; ) Cr(k);
  }
  function Rh(l, t) {
    var a = cl;
    cl |= 2;
    var e = Rr(), n = jr();
    yl !== l || F !== t ? (qu = null, Yu = tt() + 500, Re(l, t)) : Ue = Ke(
      l,
      t
    );
    l: do
      try {
        if (sl !== 0 && k !== null) {
          t = k;
          var u = gt;
          t: switch (sl) {
            case 1:
              sl = 0, gt = null, je(l, t, u, 1);
              break;
            case 2:
            case 9:
              if (Zs(u)) {
                sl = 0, gt = null, Hr(t);
                break;
              }
              t = function() {
                sl !== 2 && sl !== 9 || yl !== l || (sl = 7), qt(l);
              }, u.then(t, t);
              break l;
            case 3:
              sl = 7;
              break l;
            case 4:
              sl = 5;
              break l;
            case 7:
              Zs(u) ? (sl = 0, gt = null, Hr(t)) : (sl = 0, gt = null, je(l, t, u, 7));
              break;
            case 5:
              var i = null;
              switch (k.tag) {
                case 26:
                  i = k.memoizedState;
                case 5:
                case 27:
                  var c = k;
                  if (i ? Sd(i) : c.stateNode.complete) {
                    sl = 0, gt = null;
                    var o = c.sibling;
                    if (o !== null) k = o;
                    else {
                      var p = c.return;
                      p !== null ? (k = p, Qu(p)) : k = null;
                    }
                    break t;
                  }
              }
              sl = 0, gt = null, je(l, t, u, 5);
              break;
            case 6:
              sl = 0, gt = null, je(l, t, u, 6);
              break;
            case 8:
              $c(), Nl = 6;
              break l;
            default:
              throw Error(r(462));
          }
        }
        jh();
        break;
      } catch (x) {
        Dr(l, x);
      }
    while (!0);
    return Jt = Qa = null, E.H = e, E.A = n, cl = a, k !== null ? 0 : (yl = null, F = 0, cu(), Nl);
  }
  function jh() {
    for (; k !== null && !X(); )
      Cr(k);
  }
  function Cr(l) {
    var t = nr(l.alternate, l, ea);
    l.memoizedProps = l.pendingProps, t === null ? Qu(l) : k = t;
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
          F
        );
        break;
      case 11:
        t = Io(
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
        ir(a, t), t = k = Rs(t, ea), t = nr(a, t, ea);
    }
    l.memoizedProps = l.pendingProps, t === null ? Qu(l) : k = t;
  }
  function je(l, t, a, e) {
    Jt = Qa = null, rc(t), xe = null, sn = 0;
    var n = t.return;
    try {
      if (Eh(
        l,
        n,
        t,
        a,
        F
      )) {
        Nl = 1, Uu(
          l,
          Nt(a, l.current)
        ), k = null;
        return;
      }
    } catch (u) {
      if (n !== null) throw k = n, u;
      Nl = 1, Uu(
        l,
        Nt(a, l.current)
      ), k = null;
      return;
    }
    t.flags & 32768 ? (P || e === 1 ? l = !0 : Ue || (F & 536870912) !== 0 ? l = !1 : (ba = l = !0, (e === 2 || e === 9 || e === 3 || e === 6) && (e = yt.current, e !== null && e.tag === 13 && (e.flags |= 16384))), Lr(t, l)) : Qu(t);
  }
  function Qu(l) {
    var t = l;
    do {
      if ((t.flags & 32768) !== 0) {
        Lr(
          t,
          ba
        );
        return;
      }
      l = t.return;
      var a = Th(
        t.alternate,
        t,
        ea
      );
      if (a !== null) {
        k = a;
        return;
      }
      if (t = t.sibling, t !== null) {
        k = t;
        return;
      }
      k = t = l;
    } while (t !== null);
    Nl === 0 && (Nl = 5);
  }
  function Lr(l, t) {
    do {
      var a = Nh(l.alternate, l);
      if (a !== null) {
        a.flags &= 32767, k = a;
        return;
      }
      if (a = l.return, a !== null && (a.flags |= 32768, a.subtreeFlags = 0, a.deletions = null), !t && (l = l.sibling, l !== null)) {
        k = l;
        return;
      }
      k = l = a;
    } while (l !== null);
    Nl = 6, k = null;
  }
  function Br(l, t, a, e, n, u, i, c, o) {
    l.cancelPendingCommit = null;
    do
      Zu();
    while (Hl !== 0);
    if ((cl & 6) !== 0) throw Error(r(327));
    if (t !== null) {
      if (t === l.current) throw Error(r(177));
      if (u = t.lanes | t.childLanes, u |= Yi, d0(
        l,
        a,
        u,
        i,
        c,
        o
      ), l === yl && (k = yl = null, F = 0), Me = t, xa = l, na = a, wc = u, Jc = n, zr = e, (t.subtreeFlags & 10256) !== 0 || (t.flags & 10256) !== 0 ? (l.callbackNode = null, l.callbackPriority = 0, Bh(Kn, function() {
        return Qr(), null;
      })) : (l.callbackNode = null, l.callbackPriority = 0), e = (t.flags & 13878) !== 0, (t.subtreeFlags & 13878) !== 0 || e) {
        e = E.T, E.T = null, n = _.p, _.p = 2, i = cl, cl |= 4;
        try {
          zh(l, t, a);
        } finally {
          cl = i, _.p = n, E.T = e;
        }
      }
      Hl = 1, Yr(), qr(), Gr();
    }
  }
  function Yr() {
    if (Hl === 1) {
      Hl = 0;
      var l = xa, t = Me, a = (t.flags & 13878) !== 0;
      if ((t.subtreeFlags & 13878) !== 0 || a) {
        a = E.T, E.T = null;
        var e = _.p;
        _.p = 2;
        var n = cl;
        cl |= 4;
        try {
          gr(t, l);
          var u = sf, i = As(l.containerInfo), c = u.focusedElem, o = u.selectionRange;
          if (i !== c && c && c.ownerDocument && xs(
            c.ownerDocument.documentElement,
            c
          )) {
            if (o !== null && ji(c)) {
              var p = o.start, x = o.end;
              if (x === void 0 && (x = p), "selectionStart" in c)
                c.selectionStart = p, c.selectionEnd = Math.min(
                  x,
                  c.value.length
                );
              else {
                var z = c.ownerDocument || document, g = z && z.defaultView || window;
                if (g.getSelection) {
                  var S = g.getSelection(), D = c.textContent.length, q = Math.min(o.start, D), vl = o.end === void 0 ? q : Math.min(o.end, D);
                  !S.extend && q > vl && (i = vl, vl = q, q = i);
                  var m = Es(
                    c,
                    q
                  ), d = Es(
                    c,
                    vl
                  );
                  if (m && d && (S.rangeCount !== 1 || S.anchorNode !== m.node || S.anchorOffset !== m.offset || S.focusNode !== d.node || S.focusOffset !== d.offset)) {
                    var v = z.createRange();
                    v.setStart(m.node, m.offset), S.removeAllRanges(), q > vl ? (S.addRange(v), S.extend(d.node, d.offset)) : (v.setEnd(d.node, d.offset), S.addRange(v));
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
              var T = z[c];
              T.element.scrollLeft = T.left, T.element.scrollTop = T.top;
            }
          }
          ti = !!ff, sf = ff = null;
        } finally {
          cl = n, _.p = e, E.T = a;
        }
      }
      l.current = t, Hl = 2;
    }
  }
  function qr() {
    if (Hl === 2) {
      Hl = 0;
      var l = xa, t = Me, a = (t.flags & 8772) !== 0;
      if ((t.subtreeFlags & 8772) !== 0 || a) {
        a = E.T, E.T = null;
        var e = _.p;
        _.p = 2;
        var n = cl;
        cl |= 4;
        try {
          hr(l, t.alternate, t);
        } finally {
          cl = n, _.p = e, E.T = a;
        }
      }
      Hl = 3;
    }
  }
  function Gr() {
    if (Hl === 4 || Hl === 3) {
      Hl = 0, Ze();
      var l = xa, t = Me, a = na, e = zr;
      (t.subtreeFlags & 10256) !== 0 || (t.flags & 10256) !== 0 ? Hl = 5 : (Hl = 0, Me = xa = null, Xr(l, l.pendingLanes));
      var n = l.pendingLanes;
      if (n === 0 && (Ea = null), mi(a), t = t.stateNode, dt && typeof dt.onCommitFiberRoot == "function")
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
      (na & 3) !== 0 && Zu(), qt(l), n = l.pendingLanes, (a & 261930) !== 0 && (n & 42) !== 0 ? l === kc ? zn++ : (zn = 0, kc = l) : zn = 0, _n(0);
    }
  }
  function Xr(l, t) {
    (l.pooledCacheLanes &= t) === 0 && (t = l.pooledCache, t != null && (l.pooledCache = null, cn(t)));
  }
  function Zu() {
    return Yr(), qr(), Gr(), Qr();
  }
  function Qr() {
    if (Hl !== 5) return !1;
    var l = xa, t = wc;
    wc = 0;
    var a = mi(na), e = E.T, n = _.p;
    try {
      _.p = 32 > a ? 32 : a, E.T = null, a = Jc, Jc = null;
      var u = xa, i = na;
      if (Hl = 0, Me = xa = null, na = 0, (cl & 6) !== 0) throw Error(r(331));
      var c = cl;
      if (cl |= 4, Ar(u.current), Sr(
        u,
        u.current,
        i,
        a
      ), cl = c, _n(0, !1), dt && typeof dt.onPostCommitFiberRoot == "function")
        try {
          dt.onPostCommitFiberRoot(Ve, u);
        } catch {
        }
      return !0;
    } finally {
      _.p = n, E.T = e, Xr(l, t);
    }
  }
  function Zr(l, t, a) {
    t = Nt(a, t), t = zc(l.stateNode, t, 2), l = va(l, t, 2), l !== null && (we(l, 2), qt(l));
  }
  function ol(l, t, a) {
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
          if (typeof t.type.getDerivedStateFromError == "function" || typeof e.componentDidCatch == "function" && (Ea === null || !Ea.has(e))) {
            l = Nt(a, l), a = Vo(2), e = va(t, a, 2), e !== null && (Ko(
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
      e = l.pingCache = new Uh();
      var n = /* @__PURE__ */ new Set();
      e.set(t, n);
    } else
      n = e.get(t), n === void 0 && (n = /* @__PURE__ */ new Set(), e.set(t, n));
    n.has(a) || (Zc = !0, n.add(a), l = Ch.bind(null, l, t, a), t.then(l, l));
  }
  function Ch(l, t, a) {
    var e = l.pingCache;
    e !== null && e.delete(t), l.pingedLanes |= l.suspendedLanes & a, l.warmLanes &= ~a, yl === l && (F & a) === a && (Nl === 4 || Nl === 3 && (F & 62914560) === F && 300 > tt() - Bu ? (cl & 2) === 0 && Re(l, 0) : Vc |= a, De === F && (De = 0)), qt(l);
  }
  function Vr(l, t) {
    t === 0 && (t = Bf()), l = qa(l, t), l !== null && (we(l, t), qt(l));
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
        throw Error(r(314));
    }
    e !== null && e.delete(t), Vr(l, a);
  }
  function Bh(l, t) {
    return Qe(l, t);
  }
  var Vu = null, Ce = null, Ic = !1, Ku = !1, Pc = !1, Ta = 0;
  function qt(l) {
    l !== Ce && l.next === null && (Ce === null ? Vu = Ce = l : Ce = Ce.next = l), Ku = !0, Ic || (Ic = !0, qh());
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
              u = (1 << 31 - ht(42 | l) + 1) - 1, u &= n & ~(i & ~c), u = u & 201326741 ? u & 201326741 | 1 : u ? u | 2 : 0;
            }
            u !== 0 && (a = !0, kr(e, u));
          } else
            u = F, u = $n(
              e,
              e === yl ? u : 0,
              e.cancelPendingCommit !== null || e.timeoutHandle !== -1
            ), (u & 3) === 0 || Ke(e, u) || (a = !0, kr(e, u));
          e = e.next;
        }
      while (a);
      Pc = !1;
    }
  }
  function Yh() {
    Kr();
  }
  function Kr() {
    Ku = Ic = !1;
    var l = 0;
    Ta !== 0 && $h() && (l = Ta);
    for (var t = tt(), a = null, e = Vu; e !== null; ) {
      var n = e.next, u = wr(e, t);
      u === 0 ? (e.next = null, a === null ? Vu = n : a.next = n, n === null && (Ce = a)) : (a = e, (l !== 0 || (u & 3) !== 0) && (Ku = !0)), e = n;
    }
    Hl !== 0 && Hl !== 5 || _n(l), Ta !== 0 && (Ta = 0);
  }
  function wr(l, t) {
    for (var a = l.suspendedLanes, e = l.pingedLanes, n = l.expirationTimes, u = l.pendingLanes & -62914561; 0 < u; ) {
      var i = 31 - ht(u), c = 1 << i, o = n[i];
      o === -1 ? ((c & a) === 0 || (c & e) !== 0) && (n[i] = r0(c, t)) : o <= t && (l.expiredLanes |= c), u &= ~c;
    }
    if (t = yl, a = F, a = $n(
      l,
      l === t ? a : 0,
      l.cancelPendingCommit !== null || l.timeoutHandle !== -1
    ), e = l.callbackNode, a === 0 || l === t && (sl === 2 || sl === 9) || l.cancelPendingCommit !== null)
      return e !== null && e !== null && ja(e), l.callbackNode = null, l.callbackPriority = 0;
    if ((a & 3) === 0 || Ke(l, a)) {
      if (t = a & -a, t === l.callbackPriority) return t;
      switch (e !== null && ja(e), mi(a)) {
        case 2:
        case 8:
          a = Hf;
          break;
        case 32:
          a = Kn;
          break;
        case 268435456:
          a = Lf;
          break;
        default:
          a = Kn;
      }
      return e = Jr.bind(null, l), a = Qe(a, e), l.callbackPriority = t, l.callbackNode = a, t;
    }
    return e !== null && e !== null && ja(e), l.callbackPriority = 2, l.callbackNode = null, 2;
  }
  function Jr(l, t) {
    if (Hl !== 0 && Hl !== 5)
      return l.callbackNode = null, l.callbackPriority = 0, null;
    var a = l.callbackNode;
    if (Zu() && l.callbackNode !== a)
      return null;
    var e = F;
    return e = $n(
      l,
      l === yl ? e : 0,
      l.cancelPendingCommit !== null || l.timeoutHandle !== -1
    ), e === 0 ? null : (Or(l, e, t), wr(l, tt()), l.callbackNode != null && l.callbackNode === a ? Jr.bind(null, l) : null);
  }
  function kr(l, t) {
    if (Zu()) return null;
    Or(l, t, !0);
  }
  function qh() {
    Fh(function() {
      (cl & 6) !== 0 ? Qe(
        Vn,
        Yh
      ) : Kr();
    });
  }
  function lf() {
    if (Ta === 0) {
      var l = be;
      l === 0 && (l = wn, wn <<= 1, (wn & 261888) === 0 && (wn = 256)), Ta = l;
    }
    return Ta;
  }
  function $r(l) {
    return l == null || typeof l == "symbol" || typeof l == "boolean" ? null : typeof l == "function" ? l : Pn("" + l);
  }
  function Wr(l, t) {
    var a = t.ownerDocument.createElement("input");
    return a.name = t.name, a.value = t.value, l.id && a.setAttribute("form", l.id), t.parentNode.insertBefore(a, t), l = new FormData(l), a.parentNode.removeChild(a), l;
  }
  function Gh(l, t, a, e, n) {
    if (t === "submit" && a && a.stateNode === n) {
      var u = $r(
        (n[ut] || null).action
      ), i = e.submitter;
      i && (t = (t = i[ut] || null) ? $r(t.formAction) : i.getAttribute("formAction"), t !== null && (u = t, i = null));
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
                if (Ta !== 0) {
                  var o = i ? Wr(n, i) : new FormData(n);
                  Sc(
                    a,
                    {
                      pending: !0,
                      data: o,
                      method: n.method,
                      action: u
                    },
                    null,
                    o
                  );
                }
              } else
                typeof u == "function" && (c.preventDefault(), o = i ? Wr(n, i) : new FormData(n), Sc(
                  a,
                  {
                    pending: !0,
                    data: o,
                    method: n.method,
                    action: u
                  },
                  u,
                  o
                ));
            },
            currentTarget: n
          }
        ]
      });
    }
  }
  for (var tf = 0; tf < Bi.length; tf++) {
    var af = Bi[tf], Xh = af.toLowerCase(), Qh = af[0].toUpperCase() + af.slice(1);
    jt(
      Xh,
      "on" + Qh
    );
  }
  jt(zs, "onAnimationEnd"), jt(_s, "onAnimationIteration"), jt(Os, "onAnimationStart"), jt("dblclick", "onDoubleClick"), jt("focusin", "onFocus"), jt("focusout", "onBlur"), jt(nh, "onTransitionRun"), jt(uh, "onTransitionStart"), jt(ih, "onTransitionCancel"), jt(Us, "onTransitionEnd"), ue("onMouseEnter", ["mouseout", "mouseover"]), ue("onMouseLeave", ["mouseout", "mouseover"]), ue("onPointerEnter", ["pointerout", "pointerover"]), ue("onPointerLeave", ["pointerout", "pointerover"]), Ha(
    "onChange",
    "change click focusin focusout input keydown keyup selectionchange".split(" ")
  ), Ha(
    "onSelect",
    "focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(
      " "
    )
  ), Ha("onBeforeInput", [
    "compositionend",
    "keypress",
    "textInput",
    "paste"
  ]), Ha(
    "onCompositionEnd",
    "compositionend focusout keydown keypress keyup mousedown".split(" ")
  ), Ha(
    "onCompositionStart",
    "compositionstart focusout keydown keypress keyup mousedown".split(" ")
  ), Ha(
    "onCompositionUpdate",
    "compositionupdate focusout keydown keypress keyup mousedown".split(" ")
  );
  var On = "abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(
    " "
  ), Zh = new Set(
    "beforetoggle cancel close invalid load scroll scrollend toggle".split(" ").concat(On)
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
            var c = e[i], o = c.instance, p = c.currentTarget;
            if (c = c.listener, o !== u && n.isPropagationStopped())
              break l;
            u = c, n.currentTarget = p;
            try {
              u(n);
            } catch (x) {
              iu(x);
            }
            n.currentTarget = null, u = o;
          }
        else
          for (i = 0; i < e.length; i++) {
            if (c = e[i], o = c.instance, p = c.currentTarget, c = c.listener, o !== u && n.isPropagationStopped())
              break l;
            u = c, n.currentTarget = p;
            try {
              u(n);
            } catch (x) {
              iu(x);
            }
            n.currentTarget = null, u = o;
          }
      }
    }
  }
  function $(l, t) {
    var a = t[vi];
    a === void 0 && (a = t[vi] = /* @__PURE__ */ new Set());
    var e = l + "__bubble";
    a.has(e) || (Ir(t, l, 2, !1), a.add(e));
  }
  function ef(l, t, a) {
    var e = 0;
    t && (e |= 4), Ir(
      a,
      l,
      e,
      t
    );
  }
  var wu = "_reactListening" + Math.random().toString(36).slice(2);
  function nf(l) {
    if (!l[wu]) {
      l[wu] = !0, Vf.forEach(function(a) {
        a !== "selectionchange" && (Zh.has(a) || ef(a, !1, l), ef(a, !0, l));
      });
      var t = l.nodeType === 9 ? l : l.ownerDocument;
      t === null || t[wu] || (t[wu] = !0, ef("selectionchange", !1, t));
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
              var o = i.tag;
              if ((o === 3 || o === 4) && i.stateNode.containerInfo === n)
                return;
              i = i.return;
            }
          for (; c !== null; ) {
            if (i = ae(c), i === null) return;
            if (o = i.tag, o === 5 || o === 6 || o === 26 || o === 27) {
              e = u = i;
              continue l;
            }
            c = c.parentNode;
          }
        }
        e = e.return;
      }
    as(function() {
      var p = u, x = xi(a), z = [];
      l: {
        var g = Ds.get(l);
        if (g !== void 0) {
          var S = eu, D = l;
          switch (l) {
            case "keypress":
              if (tu(a) === 0) break l;
            case "keydown":
            case "keyup":
              S = L0;
              break;
            case "focusin":
              D = "focus", S = Oi;
              break;
            case "focusout":
              D = "blur", S = Oi;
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
              S = us;
              break;
            case "drag":
            case "dragend":
            case "dragenter":
            case "dragexit":
            case "dragleave":
            case "dragover":
            case "dragstart":
            case "drop":
              S = T0;
              break;
            case "touchcancel":
            case "touchend":
            case "touchmove":
            case "touchstart":
              S = q0;
              break;
            case zs:
            case _s:
            case Os:
              S = _0;
              break;
            case Us:
              S = X0;
              break;
            case "scroll":
            case "scrollend":
              S = x0;
              break;
            case "wheel":
              S = Z0;
              break;
            case "copy":
            case "cut":
            case "paste":
              S = U0;
              break;
            case "gotpointercapture":
            case "lostpointercapture":
            case "pointercancel":
            case "pointerdown":
            case "pointermove":
            case "pointerout":
            case "pointerover":
            case "pointerup":
              S = cs;
              break;
            case "toggle":
            case "beforetoggle":
              S = K0;
          }
          var q = (t & 4) !== 0, vl = !q && (l === "scroll" || l === "scrollend"), m = q ? g !== null ? g + "Capture" : null : g;
          q = [];
          for (var d = p, v; d !== null; ) {
            var T = d;
            if (v = T.stateNode, T = T.tag, T !== 5 && T !== 26 && T !== 27 || v === null || m === null || (T = $e(d, m), T != null && q.push(
              Un(d, T, v)
            )), vl) break;
            d = d.return;
          }
          0 < q.length && (g = new S(
            g,
            D,
            null,
            a,
            x
          ), z.push({ event: g, listeners: q }));
        }
      }
      if ((t & 7) === 0) {
        l: {
          if (g = l === "mouseover" || l === "pointerover", S = l === "mouseout" || l === "pointerout", g && a !== Ei && (D = a.relatedTarget || a.fromElement) && (ae(D) || D[te]))
            break l;
          if ((S || g) && (g = x.window === x ? x : (g = x.ownerDocument) ? g.defaultView || g.parentWindow : window, S ? (D = a.relatedTarget || a.toElement, S = p, D = D ? ae(D) : null, D !== null && (vl = H(D), q = D.tag, D !== vl || q !== 5 && q !== 27 && q !== 6) && (D = null)) : (S = null, D = p), S !== D)) {
            if (q = us, T = "onMouseLeave", m = "onMouseEnter", d = "mouse", (l === "pointerout" || l === "pointerover") && (q = cs, T = "onPointerLeave", m = "onPointerEnter", d = "pointer"), vl = S == null ? g : ke(S), v = D == null ? g : ke(D), g = new q(
              T,
              d + "leave",
              S,
              a,
              x
            ), g.target = vl, g.relatedTarget = v, T = null, ae(x) === p && (q = new q(
              m,
              d + "enter",
              D,
              a,
              x
            ), q.target = v, q.relatedTarget = vl, T = q), vl = T, S && D)
              t: {
                for (q = Vh, m = S, d = D, v = 0, T = m; T; T = q(T))
                  v++;
                T = 0;
                for (var B = d; B; B = q(B))
                  T++;
                for (; 0 < v - T; )
                  m = q(m), v--;
                for (; 0 < T - v; )
                  d = q(d), T--;
                for (; v--; ) {
                  if (m === d || d !== null && m === d.alternate) {
                    q = m;
                    break t;
                  }
                  m = q(m), d = q(d);
                }
                q = null;
              }
            else q = null;
            S !== null && Pr(
              z,
              g,
              S,
              q,
              !1
            ), D !== null && vl !== null && Pr(
              z,
              vl,
              D,
              q,
              !0
            );
          }
        }
        l: {
          if (g = p ? ke(p) : window, S = g.nodeName && g.nodeName.toLowerCase(), S === "select" || S === "input" && g.type === "file")
            var el = vs;
          else if (hs(g))
            if (ys)
              el = th;
            else {
              el = P0;
              var j = I0;
            }
          else
            S = g.nodeName, !S || S.toLowerCase() !== "input" || g.type !== "checkbox" && g.type !== "radio" ? p && Si(p.elementType) && (el = vs) : el = lh;
          if (el && (el = el(l, p))) {
            ms(
              z,
              el,
              a,
              x
            );
            break l;
          }
          j && j(l, g, p), l === "focusout" && p && g.type === "number" && p.memoizedProps.value != null && bi(g, "number", g.value);
        }
        switch (j = p ? ke(p) : window, l) {
          case "focusin":
            (hs(j) || j.contentEditable === "true") && (re = j, Ci = p, en = null);
            break;
          case "focusout":
            en = Ci = re = null;
            break;
          case "mousedown":
            Hi = !0;
            break;
          case "contextmenu":
          case "mouseup":
          case "dragend":
            Hi = !1, Ts(z, a, x);
            break;
          case "selectionchange":
            if (eh) break;
          case "keydown":
          case "keyup":
            Ts(z, a, x);
        }
        var w;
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
          oe ? rs(l, a) && (I = "onCompositionEnd") : l === "keydown" && a.keyCode === 229 && (I = "onCompositionStart");
        I && (fs && a.locale !== "ko" && (oe || I !== "onCompositionStart" ? I === "onCompositionEnd" && oe && (w = es()) : (fa = x, Ni = "value" in fa ? fa.value : fa.textContent, oe = !0)), j = Ju(p, I), 0 < j.length && (I = new is(
          I,
          l,
          null,
          a,
          x
        ), z.push({ event: I, listeners: j }), w ? I.data = w : (w = ds(a), w !== null && (I.data = w)))), (w = J0 ? k0(l, a) : $0(l, a)) && (I = Ju(p, "onBeforeInput"), 0 < I.length && (j = new is(
          "onBeforeInput",
          "beforeinput",
          null,
          a,
          x
        ), z.push({
          event: j,
          listeners: I
        }), j.data = w)), Gh(
          z,
          l,
          p,
          a,
          x
        );
      }
      Fr(z, t);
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
      if (n = n.tag, n !== 5 && n !== 26 && n !== 27 || u === null || (n = $e(l, a), n != null && e.unshift(
        Un(l, n, u)
      ), n = $e(l, t), n != null && e.push(
        Un(l, n, u)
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
      var c = a, o = c.alternate, p = c.stateNode;
      if (c = c.tag, o !== null && o === e) break;
      c !== 5 && c !== 26 && c !== 27 || p === null || (o = p, n ? (p = $e(a, u), p != null && i.unshift(
        Un(a, p, o)
      )) : n || (p = $e(a, u), p != null && i.push(
        Un(a, p, o)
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
  function ml(l, t, a, e, n, u) {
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
          typeof u == "function" && (a === "formAction" ? (t !== "input" && ml(l, t, "name", n.name, n, null), ml(
            l,
            t,
            "formEncType",
            n.formEncType,
            n,
            null
          ), ml(
            l,
            t,
            "formMethod",
            n.formMethod,
            n,
            null
          ), ml(
            l,
            t,
            "formTarget",
            n.formTarget,
            n,
            null
          )) : (ml(l, t, "encType", n.encType, n, null), ml(l, t, "method", n.method, n, null), ml(l, t, "target", n.target, n, null)));
        if (e == null || typeof e == "symbol" || typeof e == "boolean") {
          l.removeAttribute(a);
          break;
        }
        e = Pn("" + e), l.setAttribute(a, e);
        break;
      case "onClick":
        e != null && (l.onclick = Zt);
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
            throw Error(r(61));
          if (a = e.__html, a != null) {
            if (n.children != null) throw Error(r(60));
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
        $("beforetoggle", l), $("toggle", l), Wn(l, "popover", e);
        break;
      case "xlinkActuate":
        Qt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:actuate",
          e
        );
        break;
      case "xlinkArcrole":
        Qt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:arcrole",
          e
        );
        break;
      case "xlinkRole":
        Qt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:role",
          e
        );
        break;
      case "xlinkShow":
        Qt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:show",
          e
        );
        break;
      case "xlinkTitle":
        Qt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:title",
          e
        );
        break;
      case "xlinkType":
        Qt(
          l,
          "http://www.w3.org/1999/xlink",
          "xlink:type",
          e
        );
        break;
      case "xmlBase":
        Qt(
          l,
          "http://www.w3.org/XML/1998/namespace",
          "xml:base",
          e
        );
        break;
      case "xmlLang":
        Qt(
          l,
          "http://www.w3.org/XML/1998/namespace",
          "xml:lang",
          e
        );
        break;
      case "xmlSpace":
        Qt(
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
        (!(2 < a.length) || a[0] !== "o" && a[0] !== "O" || a[1] !== "n" && a[1] !== "N") && (a = S0.get(a) || a, Wn(l, a, e));
    }
  }
  function cf(l, t, a, e, n, u) {
    switch (a) {
      case "style":
        ls(l, e, u);
        break;
      case "dangerouslySetInnerHTML":
        if (e != null) {
          if (typeof e != "object" || !("__html" in e))
            throw Error(r(61));
          if (a = e.__html, a != null) {
            if (n.children != null) throw Error(r(60));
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
        e != null && (l.onclick = Zt);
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
            if (a[0] === "o" && a[1] === "n" && (n = a.endsWith("Capture"), t = a.slice(2, n ? a.length - 7 : void 0), u = l[ut] || null, u = u != null ? u[a] : null, typeof u == "function" && l.removeEventListener(t, u, n), typeof e == "function")) {
              typeof u != "function" && u !== null && (a in l ? l[a] = null : l.hasAttribute(a) && l.removeAttribute(a)), l.addEventListener(t, e, n);
              break l;
            }
            a in l ? l[a] = e : e === !0 ? l.setAttribute(a, "") : Wn(l, a, e);
          }
    }
  }
  function $l(l, t, a) {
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
                  throw Error(r(137, t));
                default:
                  ml(l, t, u, i, a, null);
              }
          }
        n && ml(l, t, "srcSet", a.srcSet, a, null), e && ml(l, t, "src", a.src, a, null);
        return;
      case "input":
        $("invalid", l);
        var c = u = i = n = null, o = null, p = null;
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
                  o = x;
                  break;
                case "defaultChecked":
                  p = x;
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
                    throw Error(r(137, t));
                  break;
                default:
                  ml(l, t, e, x, a, null);
              }
          }
        Wf(
          l,
          u,
          c,
          o,
          p,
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
                ml(l, t, n, c, a, null);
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
                if (c != null) throw Error(r(91));
                break;
              default:
                ml(l, t, i, c, a, null);
            }
        If(l, e, n, u);
        return;
      case "option":
        for (o in a)
          a.hasOwnProperty(o) && (e = a[o], e != null) && (o === "selected" ? l.selected = e && typeof e != "function" && typeof e != "symbol" : ml(l, t, o, e, a, null));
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
        for (p in a)
          if (a.hasOwnProperty(p) && (e = a[p], e != null))
            switch (p) {
              case "children":
              case "dangerouslySetInnerHTML":
                throw Error(r(137, t));
              default:
                ml(l, t, p, e, a, null);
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
      a.hasOwnProperty(c) && (e = a[c], e != null && ml(l, t, c, e, a, null));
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
        var n = null, u = null, i = null, c = null, o = null, p = null, x = null;
        for (S in a) {
          var z = a[S];
          if (a.hasOwnProperty(S) && z != null)
            switch (S) {
              case "checked":
                break;
              case "value":
                break;
              case "defaultValue":
                o = z;
              default:
                e.hasOwnProperty(S) || ml(l, t, S, null, e, z);
            }
        }
        for (var g in e) {
          var S = e[g];
          if (z = a[g], e.hasOwnProperty(g) && (S != null || z != null))
            switch (g) {
              case "type":
                u = S;
                break;
              case "name":
                n = S;
                break;
              case "checked":
                p = S;
                break;
              case "defaultChecked":
                x = S;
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
                  throw Error(r(137, t));
                break;
              default:
                S !== z && ml(
                  l,
                  t,
                  g,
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
          o,
          p,
          x,
          u,
          n
        );
        return;
      case "select":
        S = i = c = g = null;
        for (u in a)
          if (o = a[u], a.hasOwnProperty(u) && o != null)
            switch (u) {
              case "value":
                break;
              case "multiple":
                S = o;
              default:
                e.hasOwnProperty(u) || ml(
                  l,
                  t,
                  u,
                  null,
                  e,
                  o
                );
            }
        for (n in e)
          if (u = e[n], o = a[n], e.hasOwnProperty(n) && (u != null || o != null))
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
                u !== o && ml(
                  l,
                  t,
                  n,
                  u,
                  e,
                  o
                );
            }
        t = c, a = i, e = S, g != null ? ie(l, !!a, g, !1) : !!e != !!a && (t != null ? ie(l, !!a, t, !0) : ie(l, !!a, a ? [] : "", !1));
        return;
      case "textarea":
        S = g = null;
        for (c in a)
          if (n = a[c], a.hasOwnProperty(c) && n != null && !e.hasOwnProperty(c))
            switch (c) {
              case "value":
                break;
              case "children":
                break;
              default:
                ml(l, t, c, null, e, n);
            }
        for (i in e)
          if (n = e[i], u = a[i], e.hasOwnProperty(i) && (n != null || u != null))
            switch (i) {
              case "value":
                g = n;
                break;
              case "defaultValue":
                S = n;
                break;
              case "children":
                break;
              case "dangerouslySetInnerHTML":
                if (n != null) throw Error(r(91));
                break;
              default:
                n !== u && ml(l, t, i, n, e, u);
            }
        Ff(l, g, S);
        return;
      case "option":
        for (var D in a)
          g = a[D], a.hasOwnProperty(D) && g != null && !e.hasOwnProperty(D) && (D === "selected" ? l.selected = !1 : ml(
            l,
            t,
            D,
            null,
            e,
            g
          ));
        for (o in e)
          g = e[o], S = a[o], e.hasOwnProperty(o) && g !== S && (g != null || S != null) && (o === "selected" ? l.selected = g && typeof g != "function" && typeof g != "symbol" : ml(
            l,
            t,
            o,
            g,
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
          g = a[q], a.hasOwnProperty(q) && g != null && !e.hasOwnProperty(q) && ml(l, t, q, null, e, g);
        for (p in e)
          if (g = e[p], S = a[p], e.hasOwnProperty(p) && g !== S && (g != null || S != null))
            switch (p) {
              case "children":
              case "dangerouslySetInnerHTML":
                if (g != null)
                  throw Error(r(137, t));
                break;
              default:
                ml(
                  l,
                  t,
                  p,
                  g,
                  e,
                  S
                );
            }
        return;
      default:
        if (Si(t)) {
          for (var vl in a)
            g = a[vl], a.hasOwnProperty(vl) && g !== void 0 && !e.hasOwnProperty(vl) && cf(
              l,
              t,
              vl,
              void 0,
              e,
              g
            );
          for (x in e)
            g = e[x], S = a[x], !e.hasOwnProperty(x) || g === S || g === void 0 && S === void 0 || cf(
              l,
              t,
              x,
              g,
              e,
              S
            );
          return;
        }
    }
    for (var m in a)
      g = a[m], a.hasOwnProperty(m) && g != null && !e.hasOwnProperty(m) && ml(l, t, m, null, e, g);
    for (z in e)
      g = e[z], S = a[z], !e.hasOwnProperty(z) || g === S || g == null && S == null || ml(l, t, z, g, e, S);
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
            var o = a[e], p = o.startTime;
            if (p > c) break;
            var x = o.transferSize, z = o.initiatorType;
            x && ad(z) && (o = o.responseEnd, i += x * (o < c ? 1 : (c - p) / (o - p)));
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
  function of(l, t) {
    return l === "textarea" || l === "noscript" || typeof t.children == "string" || typeof t.children == "number" || typeof t.children == "bigint" || typeof t.dangerouslySetInnerHTML == "object" && t.dangerouslySetInnerHTML !== null && t.dangerouslySetInnerHTML.__html != null;
  }
  var rf = null;
  function $h() {
    var l = window.event;
    return l && l.type === "popstate" ? l === rf ? !1 : (rf = l, !0) : (rf = null, !1);
  }
  var ud = typeof setTimeout == "function" ? setTimeout : void 0, Wh = typeof clearTimeout == "function" ? clearTimeout : void 0, id = typeof Promise == "function" ? Promise : void 0, Fh = typeof queueMicrotask == "function" ? queueMicrotask : typeof id < "u" ? function(l) {
    return id.resolve(null).then(l).catch(Ih);
  } : ud;
  function Ih(l) {
    setTimeout(function() {
      throw l;
    });
  }
  function Na(l) {
    return l === "head";
  }
  function cd(l, t) {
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
          Dn(l.ownerDocument.documentElement);
        else if (a === "head") {
          a = l.ownerDocument.head, Dn(a);
          for (var u = a.firstChild; u; ) {
            var i = u.nextSibling, c = u.nodeName;
            u[Je] || c === "SCRIPT" || c === "STYLE" || c === "LINK" && u.rel.toLowerCase() === "stylesheet" || a.removeChild(u), u = i;
          }
        } else
          a === "body" && Dn(l.ownerDocument.body);
      a = n;
    } while (a);
    Ye(t);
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
  function Ph(l, t, a, e) {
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
      if (l = Dt(l.nextSibling), l === null) break;
    }
    return null;
  }
  function lm(l, t, a) {
    if (t === "") return null;
    for (; l.nodeType !== 3; )
      if ((l.nodeType !== 1 || l.nodeName !== "INPUT" || l.type !== "hidden") && !a || (l = Dt(l.nextSibling), l === null)) return null;
    return l;
  }
  function sd(l, t) {
    for (; l.nodeType !== 8; )
      if ((l.nodeType !== 1 || l.nodeName !== "INPUT" || l.type !== "hidden") && !t || (l = Dt(l.nextSibling), l === null)) return null;
    return l;
  }
  function hf(l) {
    return l.data === "$?" || l.data === "$~";
  }
  function mf(l) {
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
  function Dt(l) {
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
  function od(l) {
    l = l.nextSibling;
    for (var t = 0; l; ) {
      if (l.nodeType === 8) {
        var a = l.data;
        if (a === "/$" || a === "/&") {
          if (t === 0)
            return Dt(l.nextSibling);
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
        if (l = t.documentElement, !l) throw Error(r(452));
        return l;
      case "head":
        if (l = t.head, !l) throw Error(r(453));
        return l;
      case "body":
        if (l = t.body, !l) throw Error(r(454));
        return l;
      default:
        throw Error(r(451));
    }
  }
  function Dn(l) {
    for (var t = l.attributes; t.length; )
      l.removeAttributeNode(t[0]);
    yi(l);
  }
  var Mt = /* @__PURE__ */ new Map(), hd = /* @__PURE__ */ new Set();
  function $u(l) {
    return typeof l.getRootNode == "function" ? l.getRootNode() : l.nodeType === 9 ? l : l.ownerDocument;
  }
  var ua = _.d;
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
    var l = ua.f(), t = Gu();
    return l || t;
  }
  function em(l) {
    var t = ee(l);
    t !== null && t.tag === 5 && t.type === "form" ? Do(t) : ua.r(l);
  }
  var He = typeof document > "u" ? null : document;
  function md(l, t, a) {
    var e = He;
    if (e && typeof t == "string" && t) {
      var n = At(t);
      n = 'link[rel="' + l + '"][href="' + n + '"]', typeof a == "string" && (n += '[crossorigin="' + a + '"]'), hd.has(n) || (hd.add(n), l = { rel: l, crossOrigin: a, href: t }, e.querySelector(n) === null && (t = e.createElement("link"), $l(t, "link", l), ql(t), e.head.appendChild(t)));
    }
  }
  function nm(l) {
    ua.D(l), md("dns-prefetch", l, null);
  }
  function um(l, t) {
    ua.C(l, t), md("preconnect", l, t);
  }
  function im(l, t, a) {
    ua.L(l, t, a);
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
      Mt.has(u) || (l = C(
        {
          rel: "preload",
          href: t === "image" && a && a.imageSrcSet ? void 0 : l,
          as: t
        },
        a
      ), Mt.set(u, l), e.querySelector(n) !== null || t === "style" && e.querySelector(Mn(u)) || t === "script" && e.querySelector(Rn(u)) || (t = e.createElement("link"), $l(t, "link", l), ql(t), e.head.appendChild(t)));
    }
  }
  function cm(l, t) {
    ua.m(l, t);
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
      if (!Mt.has(u) && (l = C({ rel: "modulepreload", href: l }, t), Mt.set(u, l), a.querySelector(n) === null)) {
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
        e = a.createElement("link"), $l(e, "link", l), ql(e), a.head.appendChild(e);
      }
    }
  }
  function fm(l, t, a) {
    ua.S(l, t, a);
    var e = He;
    if (e && l) {
      var n = ne(e).hoistableStyles, u = Le(l);
      t = t || "default";
      var i = n.get(u);
      if (!i) {
        var c = { loading: 0, preload: null };
        if (i = e.querySelector(
          Mn(u)
        ))
          c.loading = 5;
        else {
          l = C(
            { rel: "stylesheet", href: l, "data-precedence": t },
            a
          ), (a = Mt.get(u)) && yf(l, a);
          var o = i = e.createElement("link");
          ql(o), $l(o, "link", l), o._p = new Promise(function(p, x) {
            o.onload = p, o.onerror = x;
          }), o.addEventListener("load", function() {
            c.loading |= 1;
          }), o.addEventListener("error", function() {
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
  function sm(l, t) {
    ua.X(l, t);
    var a = He;
    if (a && l) {
      var e = ne(a).hoistableScripts, n = Be(l), u = e.get(n);
      u || (u = a.querySelector(Rn(n)), u || (l = C({ src: l, async: !0 }, t), (t = Mt.get(n)) && pf(l, t), u = a.createElement("script"), ql(u), $l(u, "link", l), a.head.appendChild(u)), u = {
        type: "script",
        instance: u,
        count: 1,
        state: null
      }, e.set(n, u));
    }
  }
  function om(l, t) {
    ua.M(l, t);
    var a = He;
    if (a && l) {
      var e = ne(a).hoistableScripts, n = Be(l), u = e.get(n);
      u || (u = a.querySelector(Rn(n)), u || (l = C({ src: l, async: !0, type: "module" }, t), (t = Mt.get(n)) && pf(l, t), u = a.createElement("script"), ql(u), $l(u, "link", l), a.head.appendChild(u)), u = {
        type: "script",
        instance: u,
        count: 1,
        state: null
      }, e.set(n, u));
    }
  }
  function vd(l, t, a, e) {
    var n = (n = J.current) ? $u(n) : null;
    if (!n) throw Error(r(446));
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
            Mn(l)
          )) && !u._p && (i.instance = u, i.state.loading = 5), Mt.has(l) || (a = {
            rel: "preload",
            as: "style",
            href: a.href,
            crossOrigin: a.crossOrigin,
            integrity: a.integrity,
            media: a.media,
            hrefLang: a.hrefLang,
            referrerPolicy: a.referrerPolicy
          }, Mt.set(l, a), u || rm(
            n,
            l,
            a,
            i.state
          ))), t && e === null)
            throw Error(r(528, ""));
          return i;
        }
        if (t && e !== null)
          throw Error(r(529, ""));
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
        throw Error(r(444, l));
    }
  }
  function Le(l) {
    return 'href="' + At(l) + '"';
  }
  function Mn(l) {
    return 'link[rel="stylesheet"][' + l + "]";
  }
  function yd(l) {
    return C({}, l, {
      "data-precedence": l.precedence,
      precedence: null
    });
  }
  function rm(l, t, a, e) {
    l.querySelector('link[rel="preload"][as="style"][' + t + "]") ? e.loading = 1 : (t = l.createElement("link"), e.preload = t, t.addEventListener("load", function() {
      return e.loading |= 1;
    }), t.addEventListener("error", function() {
      return e.loading |= 2;
    }), $l(t, "link", a), ql(t), l.head.appendChild(t));
  }
  function Be(l) {
    return '[src="' + At(l) + '"]';
  }
  function Rn(l) {
    return "script[async]" + l;
  }
  function pd(l, t, a) {
    if (t.count++, t.instance === null)
      switch (t.type) {
        case "style":
          var e = l.querySelector(
            'style[data-href~="' + At(a.href) + '"]'
          );
          if (e)
            return t.instance = e, ql(e), e;
          var n = C({}, a, {
            "data-href": a.href,
            "data-precedence": a.precedence,
            href: null,
            precedence: null
          });
          return e = (l.ownerDocument || l).createElement(
            "style"
          ), ql(e), $l(e, "style", n), Wu(e, a.precedence, l), t.instance = e;
        case "stylesheet":
          n = Le(a.href);
          var u = l.querySelector(
            Mn(n)
          );
          if (u)
            return t.state.loading |= 4, t.instance = u, ql(u), u;
          e = yd(a), (n = Mt.get(n)) && yf(e, n), u = (l.ownerDocument || l).createElement("link"), ql(u);
          var i = u;
          return i._p = new Promise(function(c, o) {
            i.onload = c, i.onerror = o;
          }), $l(u, "link", e), t.state.loading |= 4, Wu(u, a.precedence, l), t.instance = u;
        case "script":
          return u = Be(a.src), (n = l.querySelector(
            Rn(u)
          )) ? (t.instance = n, ql(n), n) : (e = a, (n = Mt.get(u)) && (e = C({}, a), pf(e, n)), l = l.ownerDocument || l, n = l.createElement("script"), ql(n), $l(n, "link", e), l.head.appendChild(n), t.instance = n);
        case "void":
          return null;
        default:
          throw Error(r(443, t.type));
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
      if (!(u[Je] || u[Kl] || l === "link" && u.getAttribute("rel") === "stylesheet") && u.namespaceURI !== "http://www.w3.org/2000/svg") {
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
        var n = Le(e.href), u = t.querySelector(
          Mn(n)
        );
        if (u) {
          t = u._p, t !== null && typeof t == "object" && typeof t.then == "function" && (l.count++, l = Iu.bind(l), t.then(l, l)), a.state.loading |= 4, a.instance = u, ql(u);
          return;
        }
        u = t.ownerDocument || t, e = yd(e), (n = Mt.get(n)) && yf(e, n), u = u.createElement("link"), ql(u);
        var i = u;
        i._p = new Promise(function(c, o) {
          i.onload = c, i.onerror = o;
        }), $l(u, "link", e), a.instance = u;
      }
      l.stylesheets === null && (l.stylesheets = /* @__PURE__ */ new Map()), l.stylesheets.set(a, t), (t = a.state.preload) && (a.state.loading & 3) === 0 && (l.count++, a = Iu.bind(l), t.addEventListener("load", a), t.addEventListener("error", a));
    }
  }
  var gf = 0;
  function mm(l, t) {
    return l.stylesheets && l.count === 0 && li(l, l.stylesheets), 0 < l.count || 0 < l.imgCount ? function(a) {
      var e = setTimeout(function() {
        if (l.stylesheets && li(l, l.stylesheets), l.unsuspend) {
          var u = l.unsuspend;
          l.unsuspend = null, u();
        }
      }, 6e4 + t);
      0 < l.imgBytes && gf === 0 && (gf = 62500 * kh());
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
  var jn = {
    $$typeof: Ol,
    Provider: null,
    Consumer: null,
    _currentValue: Y,
    _currentValue2: Y,
    _threadCount: 0
  };
  function ym(l, t, a, e, n, u, i, c, o) {
    this.tag = 1, this.containerInfo = l, this.pingCache = this.current = this.pendingChildren = null, this.timeoutHandle = -1, this.callbackNode = this.next = this.pendingContext = this.context = this.cancelPendingCommit = null, this.callbackPriority = 0, this.expirationTimes = di(-1), this.entangledLanes = this.shellSuspendCounter = this.errorRecoveryDisabledLanes = this.expiredLanes = this.warmLanes = this.pingedLanes = this.suspendedLanes = this.pendingLanes = 0, this.entanglements = di(0), this.hiddenUpdates = di(null), this.identifierPrefix = e, this.onUncaughtError = n, this.onCaughtError = u, this.onRecoverableError = i, this.pooledCache = null, this.pooledCacheLanes = 0, this.formState = o, this.incompleteTransitions = /* @__PURE__ */ new Map();
  }
  function Ed(l, t, a, e, n, u, i, c, o, p, x, z) {
    return l = new ym(
      l,
      t,
      a,
      i,
      o,
      p,
      x,
      z,
      c
    ), t = 1, u === !0 && (t |= 24), u = vt(3, null, null, t), l.current = u, u.stateNode = l, t = Wi(), t.refCount++, l.pooledCache = t, t.refCount++, u.memoizedState = {
      element: e,
      isDehydrated: a,
      cache: t
    }, lc(u), l;
  }
  function xd(l) {
    return l ? (l = me, l) : me;
  }
  function Ad(l, t, a, e, n, u) {
    n = xd(n), e.context === null ? e.context = n : e.pendingContext = n, e = ma(t), e.payload = { element: a }, u = u === void 0 ? null : u, u !== null && (e.callback = u), a = va(l, e, t), a !== null && (rt(a, l, t), rn(a, l, t));
  }
  function Td(l, t) {
    if (l = l.memoizedState, l !== null && l.dehydrated !== null) {
      var a = l.retryLane;
      l.retryLane = a !== 0 && a < t ? a : t;
    }
  }
  function bf(l, t) {
    Td(l, t), (l = l.alternate) && Td(l, t);
  }
  function Nd(l) {
    if (l.tag === 13 || l.tag === 31) {
      var t = qa(l, 67108864);
      t !== null && rt(t, l, 67108864), bf(l, 67108864);
    }
  }
  function zd(l) {
    if (l.tag === 13 || l.tag === 31) {
      var t = St();
      t = hi(t);
      var a = qa(l, t);
      a !== null && rt(a, l, t), bf(l, t);
    }
  }
  var ti = !0;
  function pm(l, t, a, e) {
    var n = E.T;
    E.T = null;
    var u = _.p;
    try {
      _.p = 2, Sf(l, t, a, e);
    } finally {
      _.p = u, E.T = n;
    }
  }
  function gm(l, t, a, e) {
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
    if (ti) {
      var n = Ef(e);
      if (n === null)
        uf(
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
          var u = ee(n);
          if (u !== null)
            switch (u.tag) {
              case 3:
                if (u = u.stateNode, u.current.memoizedState.isDehydrated) {
                  var i = Ca(u.pendingLanes);
                  if (i !== 0) {
                    var c = u;
                    for (c.pendingLanes |= 2, c.entangledLanes |= 2; i; ) {
                      var o = 1 << 31 - ht(i);
                      c.entanglements[1] |= o, i &= ~o;
                    }
                    qt(u), (cl & 6) === 0 && (Yu = tt() + 500, _n(0));
                  }
                }
                break;
              case 31:
              case 13:
                c = qa(u, 2), c !== null && rt(c, u, 2), Gu(), bf(u, 2);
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
    return l = xi(l), xf(l);
  }
  var ai = null;
  function xf(l) {
    if (ai = null, l = ae(l), l !== null) {
      var t = H(l);
      if (t === null) l = null;
      else {
        var a = t.tag;
        if (a === 13) {
          if (l = L(t), l !== null) return l;
          l = null;
        } else if (a === 31) {
          if (l = W(t), l !== null) return l;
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
        switch (Zn()) {
          case Vn:
            return 2;
          case Hf:
            return 8;
          case Kn:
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
  var Af = !1, za = null, _a = null, Oa = null, Cn = /* @__PURE__ */ new Map(), Hn = /* @__PURE__ */ new Map(), Ua = [], bm = "mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset".split(
    " "
  );
  function Od(l, t) {
    switch (l) {
      case "focusin":
      case "focusout":
        za = null;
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
        Cn.delete(t.pointerId);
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
    }, t !== null && (t = ee(t), t !== null && Nd(t)), l) : (l.eventSystemFlags |= e, t = l.targetContainers, n !== null && t.indexOf(n) === -1 && t.push(n), l);
  }
  function Sm(l, t, a, e, n) {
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
        return _a = Ln(
          _a,
          l,
          t,
          a,
          e,
          n
        ), !0;
      case "mouseover":
        return Oa = Ln(
          Oa,
          l,
          t,
          a,
          e,
          n
        ), !0;
      case "pointerover":
        var u = n.pointerId;
        return Cn.set(
          u,
          Ln(
            Cn.get(u) || null,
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
  function Ud(l) {
    var t = ae(l.target);
    if (t !== null) {
      var a = H(t);
      if (a !== null) {
        if (t = a.tag, t === 13) {
          if (t = L(a), t !== null) {
            l.blockedOn = t, Qf(l.priority, function() {
              zd(a);
            });
            return;
          }
        } else if (t === 31) {
          if (t = W(a), t !== null) {
            l.blockedOn = t, Qf(l.priority, function() {
              zd(a);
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
        return t = ee(a), t !== null && Nd(t), l.blockedOn = a, !1;
      t.shift();
    }
    return !0;
  }
  function Dd(l, t, a) {
    ei(l) && a.delete(t);
  }
  function Em() {
    Af = !1, za !== null && ei(za) && (za = null), _a !== null && ei(_a) && (_a = null), Oa !== null && ei(Oa) && (Oa = null), Cn.forEach(Dd), Hn.forEach(Dd);
  }
  function ni(l, t) {
    l.blockedOn === t && (l.blockedOn = null, Af || (Af = !0, f.unstable_scheduleCallback(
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
    function t(o) {
      return ni(o, l);
    }
    za !== null && ni(za, l), _a !== null && ni(_a, l), Oa !== null && ni(Oa, l), Cn.forEach(t), Hn.forEach(t);
    for (var a = 0; a < Ua.length; a++) {
      var e = Ua[a];
      e.blockedOn === l && (e.blockedOn = null);
    }
    for (; 0 < Ua.length && (a = Ua[0], a.blockedOn === null); )
      Ud(a), a.blockedOn === null && Ua.shift();
    if (a = (l.ownerDocument || l).$$reactFormReplay, a != null)
      for (e = 0; e < a.length; e += 3) {
        var n = a[e], u = a[e + 1], i = n[ut] || null;
        if (typeof u == "function")
          i || Md(a);
        else if (i) {
          var c = null;
          if (u && u.hasAttribute("formAction")) {
            if (n = u, i = u[ut] || null)
              c = i.formAction;
            else if (xf(n) !== null) continue;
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
  function Tf(l) {
    this._internalRoot = l;
  }
  ii.prototype.render = Tf.prototype.render = function(l) {
    var t = this._internalRoot;
    if (t === null) throw Error(r(409));
    var a = t.current, e = St();
    Ad(a, e, l, t, null, null);
  }, ii.prototype.unmount = Tf.prototype.unmount = function() {
    var l = this._internalRoot;
    if (l !== null) {
      this._internalRoot = null;
      var t = l.containerInfo;
      Ad(l.current, 2, null, l, null, null), Gu(), t[te] = null;
    }
  };
  function ii(l) {
    this._internalRoot = l;
  }
  ii.prototype.unstable_scheduleHydration = function(l) {
    if (l) {
      var t = Xf();
      l = { blockedOn: null, target: l, priority: t };
      for (var a = 0; a < Ua.length && t !== 0 && t < Ua[a].priority; a++) ;
      Ua.splice(a, 0, l), a === 0 && Ud(l);
    }
  };
  var jd = y.version;
  if (jd !== "19.2.3")
    throw Error(
      r(
        527,
        jd,
        "19.2.3"
      )
    );
  _.findDOMNode = function(l) {
    var t = l._reactInternals;
    if (t === void 0)
      throw typeof l.render == "function" ? Error(r(188)) : (l = Object.keys(l).join(","), Error(r(268, l)));
    return l = N(t), l = l !== null ? G(l) : null, l = l === null ? null : l.stateNode, l;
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
        Ve = ci.inject(
          xm
        ), dt = ci;
      } catch {
      }
  }
  return Yn.createRoot = function(l, t) {
    if (!M(l)) throw Error(r(299));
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
    ), l[te] = t.current, nf(l), new Tf(t);
  }, Yn.hydrateRoot = function(l, t, a) {
    if (!M(l)) throw Error(r(299));
    var e = !1, n = "", u = Go, i = Xo, c = Qo, o = null;
    return a != null && (a.unstable_strictMode === !0 && (e = !0), a.identifierPrefix !== void 0 && (n = a.identifierPrefix), a.onUncaughtError !== void 0 && (u = a.onUncaughtError), a.onCaughtError !== void 0 && (i = a.onCaughtError), a.onRecoverableError !== void 0 && (c = a.onRecoverableError), a.formState !== void 0 && (o = a.formState)), t = Ed(
      l,
      1,
      !0,
      t,
      a ?? null,
      e,
      n,
      o,
      u,
      i,
      c,
      Rd
    ), t.context = xd(null), a = t.current, e = St(), e = hi(e), n = ma(e), n.callback = null, va(a, n, e), a = e, t.current.lanes = a, we(t, a), qt(t), l[te] = t.current, nf(l), new ii(t);
  }, Yn.version = "19.2.3", Yn;
}
var Zd;
function Rm() {
  if (Zd) return zf.exports;
  Zd = 1;
  function f() {
    if (!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ > "u" || typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE != "function"))
      try {
        __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(f);
      } catch (y) {
        console.error(y);
      }
  }
  return f(), zf.exports = Mm(), zf.exports;
}
var jm = Rm(), ll = jf();
const Cm = (f) => f.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase(), Hm = (f) => f.replace(
  /^([A-Z])|[\s-_]+(\w)/g,
  (y, b, r) => r ? r.toUpperCase() : b.toLowerCase()
), Vd = (f) => {
  const y = Hm(f);
  return y.charAt(0).toUpperCase() + y.slice(1);
}, wd = (...f) => f.filter((y, b, r) => !!y && y.trim() !== "" && r.indexOf(y) === b).join(" ").trim(), Lm = (f) => {
  for (const y in f)
    if (y.startsWith("aria-") || y === "role" || y === "title")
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
const Ym = ll.forwardRef(
  ({
    color: f = "currentColor",
    size: y = 24,
    strokeWidth: b = 2,
    absoluteStrokeWidth: r,
    className: M = "",
    children: H,
    iconNode: L,
    ...W
  }, U) => ll.createElement(
    "svg",
    {
      ref: U,
      ...Bm,
      width: y,
      height: y,
      stroke: f,
      strokeWidth: r ? Number(b) * 24 / Number(y) : b,
      className: wd("lucide", M),
      ...!H && !Lm(W) && { "aria-hidden": "true" },
      ...W
    },
    [
      ...L.map(([N, G]) => ll.createElement(N, G)),
      ...Array.isArray(H) ? H : [H]
    ]
  )
);
const Gt = (f, y) => {
  const b = ll.forwardRef(
    ({ className: r, ...M }, H) => ll.createElement(Ym, {
      ref: H,
      iconNode: y,
      className: wd(
        `lucide-${Cm(Vd(f))}`,
        `lucide-${f}`,
        r
      ),
      ...M
    })
  );
  return b.displayName = Vd(f), b;
};
const qm = [
  [
    "path",
    {
      d: "M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2",
      key: "169zse"
    }
  ]
], fi = Gt("activity", qm);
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
], Xm = Gt("clipboard-list", Gm);
const Qm = [
  ["path", { d: "m9 10 3-3 3 3", key: "11gsxs" }],
  ["path", { d: "M12 13V7", key: "h0r20n" }],
  ["rect", { width: "20", height: "14", x: "2", y: "3", rx: "2", key: "48i651" }],
  ["path", { d: "M12 17v4", key: "1riwvh" }],
  ["path", { d: "M8 21h8", key: "1ev6f3" }]
], Zm = Gt("monitor-up", Qm);
const Vm = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }],
  ["path", { d: "M9 3v18", key: "fh3hqa" }],
  ["path", { d: "m16 15-3-3 3-3", key: "14y99z" }]
], Km = Gt("panel-left-close", Vm);
const wm = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }],
  ["path", { d: "M9 3v18", key: "fh3hqa" }],
  ["path", { d: "m14 9 3 3-3 3", key: "8010ee" }]
], Jm = Gt("panel-left-open", wm);
const km = [
  ["rect", { x: "14", y: "3", width: "5", height: "18", rx: "1", key: "kaeet6" }],
  ["rect", { x: "5", y: "3", width: "5", height: "18", rx: "1", key: "1wsw3u" }]
], $m = Gt("pause", km);
const Wm = [
  [
    "path",
    {
      d: "M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z",
      key: "10ikf1"
    }
  ]
], Fm = Gt("play", Wm);
const Im = [
  [
    "path",
    {
      d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      key: "oel41y"
    }
  ],
  ["path", { d: "M12 8v4", key: "1got3b" }],
  ["path", { d: "M12 16h.01", key: "1drbdi" }]
], Pm = Gt("shield-alert", Im);
const lv = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }]
], tv = Gt("square", lv);
const av = [
  ["circle", { cx: "12", cy: "8", r: "5", key: "1hypcn" }],
  ["path", { d: "M20 21a8 8 0 0 0-16 0", key: "rfgkzh" }]
], Jd = Gt("user-round", av), kd = "登录状态待确认", ev = {
  IDLE: "等待开始",
  RUNNING: "正在采集",
  PAUSED: "已暂停",
  BLOCKED: "需要人工处理",
  COMPLETED: "已完成",
  CANCELLED: "已取消"
}, nv = {
  SEARCH: "搜索条件",
  RESULTS: "读取候选",
  PROFILE_ENTRY: "进入人物资料",
  PROFILE_SECTION: "读取人物资料",
  COMPANY: "读取公司资料",
  COMMIT: "保存联系人",
  ADVANCE: "准备下一位"
}, uv = {
  START: "填写条件并开始",
  CONTINUE: "继续采集",
  PROFILE: "读取当前人物",
  RESULTS: "返回候选列表",
  RERUN_CURRENT: "从当前人物主页重新执行",
  USER_REVIEW: "请检查右侧页面后人工处理",
  RESULTS_CONTEXT: "查看采集结果"
};
function $d(f, { hasController: y = !1 } = {}) {
  const b = et(f.task) ? f.task : et(f.job) ? f.job : {}, r = et(f.browser) ? f.browser : {}, M = rl(f.executionMode) ?? "PREVIEW_READONLY", H = et(f.browserBridge) ? f.browserBridge : {}, L = et(f.counts) ? f.counts : b, W = qn(L.target ?? L.total), U = fv({
    total: W,
    completed: qn(L.completed),
    failed: qn(L.failed),
    needsHuman: qn(L.blocked ?? L.needsHuman)
  }), N = rl(f.status ?? b.status) ?? "IDLE", G = et(f.currentContact) ? f.currentContact : null, C = rl(f.taskId ?? b.taskId);
  return {
    bridge: H,
    bridgeMode: M === "BROWSER_BRIDGE",
    bridgeAuthenticated: rl(H.status) === "AUTHENTICATED",
    account: sv(et(f.account) ? f.account : null, r),
    browser: r,
    counts: L,
    total: W,
    progress: U,
    fields: rv(
      et(f.currentRecord) ? f.currentRecord : null,
      Array.isArray(f.currentEvidence) ? f.currentEvidence : []
    ),
    recent: hv(Array.isArray(f.recentResults) ? f.recentResults.filter(et) : []),
    status: N,
    statusLabel: ev[N] ?? N,
    phaseLabel: nv[rl(f.phase ?? b.phase) ?? ""] ?? "等待开始",
    operator: rl(f.currentOperatorLabel) ?? "等待下一步",
    controlled: M === "ELECTRON_CONTROLLED" && y,
    availability: et(f.controlAvailability) ? f.controlAvailability : {},
    taskId: C,
    epoch: qn(f.epoch ?? b.epoch),
    needsHuman: N === "BLOCKED" || r.needsHuman === !0 || U.needsHuman > 0,
    contactName: C ? (G && rl(G.fullName)) ?? "当前联系人" : "等待开始",
    blockedReason: rl(f.blockedReason ?? b.blockedReason),
    nextStepLabel: uv[rl(f.safeNextStep ?? b.safeNextStep) ?? ""] ?? "请人工确认"
  };
}
function iv(f) {
  return {
    UNPAIRED: "尚未连接",
    PAIRING: "正在配对",
    WAITING_FOR_LOGIN: "等待你登录",
    SECURITY_CHECK: "等待你完成安全验证",
    UNKNOWN: "页面状态待确认"
  }[f] ?? "等待连接";
}
const cv = [
  ["fullName", "联系人姓名"],
  ["title", "当前职位"],
  ["companyName", "所属公司"],
  ["linkedinUrl", "LinkedIn 主页"],
  ["sourceUrl", "采集来源"],
  ["collectedAt", "采集时间"]
];
function fv(f) {
  const y = si(f.completed), b = si(f.failed), r = si(f.needsHuman), M = si(f.total), H = y + b, L = M === 0 ? 0 : Math.min(100, Math.max(0, Math.round(H / M * 100)));
  return { processed: H, pending: Math.max(0, M - H), percent: L, needsHuman: r };
}
function sv(f, y) {
  const b = y.status === "已登录", r = y.status === kd;
  return !f || !b ? {
    name: b ? "正在读取账号资料" : r ? "登录状态待确认" : "尚未登录",
    role: b ? "等待资料页返回" : r ? "当前页面无法判定，请打开领英首页或个人主页" : "请在右侧登录 LinkedIn",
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
    avatarUrl: ov(f.avatarUrl)
  };
}
function ov(f) {
  const y = rl(f);
  if (!y) return null;
  try {
    const b = new URL(y);
    return b.protocol !== "https:" ? null : /^(?:[^.]+\.)*licdn\.(?:com|cn)$/u.test(b.hostname) ? b.href : null;
  } catch {
    return null;
  }
}
function rv(f, y = []) {
  const b = dv(f), r = et(b?.fieldStates) ? b.fieldStates : null, M = y.length > 0 ? y : Array.isArray(f?.evidence) ? f.evidence : [];
  return cv.map(([H, L]) => {
    const W = rl(b?.[H]), U = M.find((N) => et(N) && N.field === H);
    return {
      key: H,
      name: L,
      value: W,
      valueLabel: W ?? "尚未获取",
      status: rl(r?.[H]) ?? "等待获取",
      evidence: et(U) ? rl(U.excerpt) : null
    };
  });
}
function dv(f) {
  if (!f) return null;
  if (!et(f.identity)) return f;
  const y = Array.isArray(f.currentRoles) ? f.currentRoles.filter(et) : [], b = y.length === 1 ? y[0] : null;
  return {
    fullName: f.identity.fullName ?? null,
    title: b?.title ?? null,
    companyName: b?.companyName ?? null,
    linkedinUrl: f.canonicalProfileUrl ?? null,
    sourceUrl: f.canonicalProfileUrl ?? null,
    collectedAt: f.observedAt ?? null,
    fieldStates: y.length > 1 ? { title: "未知", companyName: "未知" } : f.fieldStates,
    evidence: f.evidence
  };
}
function hv(f) {
  return f.map((y, b) => ({
    recordId: rl(y.recordId) ?? `record-${b}`,
    name: rl(y.fullName) ?? "未命名联系人",
    title: rl(y.title) ?? "职位尚未获取",
    company: rl(y.companyName) ?? "公司尚未获取",
    linkedinUrl: rl(y.linkedinUrl),
    sourceUrl: rl(y.sourceUrl),
    collectedAt: rl(y.collectedAt),
    status: rl(y.status) ?? "状态未知"
  }));
}
function rl(f) {
  return typeof f == "string" && f.trim() !== "" ? f : null;
}
function et(f) {
  return f !== null && typeof f == "object" && !Array.isArray(f);
}
function si(f) {
  return Number.isFinite(f) && f >= 0 ? f : 0;
}
function qn(f) {
  return typeof f == "number" && Number.isFinite(f) && f >= 0 ? f : 0;
}
const mv = [
  ["PERSON_BASIC", "基础资料"],
  ["ABOUT", "简介"],
  ["EXPERIENCE", "经历"],
  ["EDUCATION", "教育"],
  ["SKILLS", "技能"],
  ["CONTACTS", "联系方式"],
  ["ACTIVITIES", "近期动态"],
  ["COMPANY_OVERVIEW", "公司概览"]
], vv = ["5", "10"], yv = ["5", "10", "20"], pv = "正在读取账号资料";
function gv(f) {
  return f.observedAt ? `/api/account/avatar?v=${encodeURIComponent(f.observedAt)}` : null;
}
function bv({
  state: f,
  controller: y,
  liveControls: b = null,
  liveLog: r = [],
  statusLabelOverride: M = null,
  view: H,
  focusLogin: L = !1,
  onFocusLogin: W,
  onExitFocus: U,
  eyebrow: N = "领英 · 本地采集",
  headerSlot: G,
  avatarSrc: C = gv,
  readonlyNote: dl = "仅桌面应用可执行采集；当前为本机只读预览。",
  showFocusControls: Ll = !0,
  roundSearchLabel: jl = null
}) {
  const xl = H ?? $d(
    f.runtime,
    { hasController: y !== null }
  ), { account: Al, browser: Bl, counts: lt, total: Ol, progress: Xl, fields: Fl, recent: gl, status: Q, statusLabel: Yl, phaseLabel: Cl, operator: Ql, controlled: ul, availability: pl, taskId: Zl, epoch: nt, needsHuman: Il } = xl, E = b !== null, [_, Y] = ll.useState(""), [al, il] = ll.useState(""), [s, A] = ll.useState(""), [O, R] = ll.useState("5"), [Z, J] = ll.useState("3"), [tl, Vl] = ll.useState(["PERSON_BASIC", "EXPERIENCE"]), [fl, Et] = ll.useState(!1), [Ma, Xe] = ll.useState(!1), Pa = oi(lt.completed), Rt = oi(lt.failed), Ra = Ol, le = Ra === 0 ? 0 : Math.min(100, Math.round(Pa / Ra * 100)), Xn = Q === "COMPLETED" || Q === "CANCELLED", Qn = E && Al.name === pv, Xt = ll.useMemo(() => b ? { start: b.canStart, pause: !1, rerun: !1, end: !1 } : {
    start: ul && pl.startTask !== !1 && Q === "IDLE" && _.trim().length > 0,
    pause: ul && pl.pauseAndTakeOver !== !1 && Q === "RUNNING" && Zl !== null,
    rerun: ul && pl.rerunCurrent !== !1 && Q === "PAUSED" && Zl !== null,
    end: ul && pl.endTask !== !1 && Q === "RUNNING" && Zl !== null
  }, [pl, ul, Zl, _, Q, b]);
  async function Qe(X) {
    if (X.preventDefault(), !!Xt.start) {
      if (b) {
        Et(!0);
        try {
          await b.onStart(Number(O), _.trim());
        } finally {
          Et(!1);
        }
        return;
      }
      if (y) {
        Et(!0);
        try {
          await y.startTask({
            requestNonce: `renderer-${Date.now()}-${Math.random().toString(36).slice(2)}`,
            search: { keyword: _.trim(), title: al.trim(), location: s.trim() },
            scope: [...tl].sort(),
            targetCount: Number(O),
            activityLimit: Number(Z)
          });
        } finally {
          Et(!1);
        }
      }
    }
  }
  async function ja(X) {
    if (!(!y || !Zl || fl) && !(X === "endTask" && typeof window.confirm == "function" && !window.confirm("确认结束当前采集任务？已保存的联系人会保留。"))) {
      Et(!0);
      try {
        await y[X]({ taskId: Zl, expectedEpoch: nt });
      } finally {
        Et(!1);
      }
    }
  }
  return /* @__PURE__ */ h.jsxs("aside", { className: "guided-panel", "aria-label": "采集任务面板", children: [
    /* @__PURE__ */ h.jsxs("header", { className: "panel-header collection-header", children: [
      G,
      /* @__PURE__ */ h.jsxs("div", { className: "panel-header-title-row", children: [
        /* @__PURE__ */ h.jsxs("div", { children: [
          /* @__PURE__ */ h.jsx("span", { className: "eyebrow", children: N }),
          /* @__PURE__ */ h.jsx("h1", { children: "领英采集工作台" }),
          /* @__PURE__ */ h.jsx("h2", { className: "sr-only", children: "AI 实时采集" })
        ] }),
        /* @__PURE__ */ h.jsxs("div", { className: "header-actions", children: [
          Ll && (L ? /* @__PURE__ */ h.jsx("button", { type: "button", className: "focus-exit", onClick: U, children: "退出专注" }) : /* @__PURE__ */ h.jsx("button", { type: "button", className: "focus-login", onClick: W, children: "专注登录/验证" })),
          /* @__PURE__ */ h.jsx("span", { className: `collection-status${Xn ? " is-done" : ""}`, children: M ?? Yl })
        ] })
      ] })
    ] }),
    /* @__PURE__ */ h.jsxs("div", { className: "collection-panel-body", children: [
      L && /* @__PURE__ */ h.jsx("p", { className: "focus-note", children: "Google/Apple 可能要求额外安全验证；如系统凭据不可用，请使用页面提供的其它方式或 LinkedIn 邮箱密码。应用不会代替你点击或输入验证码。" }),
      /* @__PURE__ */ h.jsxs("form", { className: "collection-card task-card collection-form", onSubmit: Qe, "aria-label": "采集条件", children: [
        /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
          /* @__PURE__ */ h.jsx(Xm, { size: 16 }),
          /* @__PURE__ */ h.jsx("span", { children: "采集条件" })
        ] }),
        !E && /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
          "关键词 *",
          /* @__PURE__ */ h.jsx("input", { "aria-label": "关键词", value: _, onChange: (X) => Y(X.target.value), placeholder: "例如：工业自动化" })
        ] }),
        !E && /* @__PURE__ */ h.jsxs("div", { className: "collection-field-row", children: [
          /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
            "职位",
            /* @__PURE__ */ h.jsx("input", { "aria-label": "职位", value: al, onChange: (X) => il(X.target.value) })
          ] }),
          /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
            "地区",
            /* @__PURE__ */ h.jsx("input", { "aria-label": "地区", value: s, onChange: (X) => A(X.target.value) })
          ] })
        ] }),
        E && /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
          "关键词（可选）",
          /* @__PURE__ */ h.jsx("input", { "aria-label": "关键词", value: _, onChange: (X) => Y(X.target.value), placeholder: "留空则采集当前页面已经搜好的结果" })
        ] }),
        E && /* @__PURE__ */ h.jsx("p", { className: "readonly-note", children: "填了关键词，点开始会自动帮你跳转到领英搜索结果页再采集；留空则维持现状，采集你已经在右侧页面搜过的结果。职位、地区暂不支持，可以写进关键词里。" }),
        /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
          "目标数量",
          /* @__PURE__ */ h.jsx("select", { "aria-label": "目标数量", value: O, onChange: (X) => R(X.target.value), children: (E ? vv : yv).map((X) => /* @__PURE__ */ h.jsxs("option", { value: X, children: [
            X,
            " 位"
          ] }, X)) })
        ] }),
        !E && /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
          "动态读取上限",
          /* @__PURE__ */ h.jsxs("select", { "aria-label": "动态读取上限", value: Z, onChange: (X) => J(X.target.value), children: [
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
          mv.map(([X, Ze]) => /* @__PURE__ */ h.jsxs("label", { children: [
            /* @__PURE__ */ h.jsx(
              "input",
              {
                type: "checkbox",
                checked: tl.includes(X),
                onChange: (tt) => Vl((Zn) => tt.target.checked ? [...Zn, X] : Zn.filter((Vn) => Vn !== X))
              }
            ),
            Ze
          ] }, X))
        ] }),
        /* @__PURE__ */ h.jsx("button", { className: "start-collection-button", type: "submit", disabled: !Xt.start || fl, children: "开始采集" }),
        !ul && !b && /* @__PURE__ */ h.jsx("p", { className: "readonly-note", children: dl })
      ] }),
      /* @__PURE__ */ h.jsxs("section", { className: "collection-card account-card", "aria-labelledby": "account-title", children: [
        /* @__PURE__ */ h.jsx(Sv, { account: Al, avatarSrc: C }),
        /* @__PURE__ */ h.jsxs("div", { className: "account-copy", children: [
          /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
            /* @__PURE__ */ h.jsx(Jd, { size: 15 }),
            /* @__PURE__ */ h.jsx("span", { children: "当前登录账号" })
          ] }),
          Qn ? /* @__PURE__ */ h.jsxs(h.Fragment, { children: [
            /* @__PURE__ */ h.jsx("h2", { id: "account-title", children: "账号资料暂时读不到" }),
            /* @__PURE__ */ h.jsx("p", { children: "这个页面的导航里没有指向你本人主页的链接，暂时解析不出姓名与头像；不影响下方的采集功能。" }),
            /* @__PURE__ */ h.jsx("p", { children: "打开你自己的 LinkedIn 主页可以让这里补上资料。" })
          ] }) : /* @__PURE__ */ h.jsxs(h.Fragment, { children: [
            /* @__PURE__ */ h.jsx("h2", { id: "account-title", children: Al.name }),
            /* @__PURE__ */ h.jsx("p", { children: Al.role }),
            Al.company && /* @__PURE__ */ h.jsx("p", { children: Al.company }),
            Al.location && /* @__PURE__ */ h.jsx("p", { children: Al.location }),
            Al.observedAt && /* @__PURE__ */ h.jsxs("time", { className: "account-observed", dateTime: Al.observedAt, children: [
              "观察于 ",
              Av(Al.observedAt)
            ] })
          ] })
        ] }),
        /* @__PURE__ */ h.jsx("span", { className: "browser-state", children: Wd(Bl.status) ?? "等待登录" }),
        Il && /* @__PURE__ */ h.jsxs("span", { className: "human-alert", children: [
          /* @__PURE__ */ h.jsx(Pm, { size: 13 }),
          "请人工处理"
        ] })
      ] }),
      /* @__PURE__ */ h.jsxs("section", { className: "collection-card task-status-card", "aria-labelledby": "status-title", children: [
        /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
          /* @__PURE__ */ h.jsx(fi, { size: 15 }),
          /* @__PURE__ */ h.jsx("span", { children: "任务状态" })
        ] }),
        /* @__PURE__ */ h.jsx("h2", { id: "status-title", children: xl.contactName }),
        /* @__PURE__ */ h.jsxs("p", { className: "current-action", children: [
          Ql,
          " · ",
          Cl
        ] }),
        Xn ? /* @__PURE__ */ h.jsxs("p", { className: "safe-next-step", children: [
          "已结束：",
          oi(lt.completed),
          " 已完成 / ",
          oi(lt.failed),
          " 失败，可在下方查看结果"
        ] }) : /* @__PURE__ */ h.jsxs("p", { className: "safe-next-step", children: [
          "下一步：",
          xl.nextStepLabel
        ] }),
        jl && /* @__PURE__ */ h.jsxs("p", { className: "round-search-label", children: [
          "本轮搜索条件：",
          jl
        ] }),
        /* @__PURE__ */ h.jsx("progress", { max: 100, value: le, "aria-label": "采集进度" }),
        /* @__PURE__ */ h.jsxs("div", { className: "progress-meta", children: [
          /* @__PURE__ */ h.jsxs("span", { children: [
            Pa,
            " / ",
            Ra,
            " 位",
            Rt > 0 ? ` · 另有 ${Rt} 次失败` : ""
          ] }),
          /* @__PURE__ */ h.jsxs("span", { children: [
            le,
            "%"
          ] })
        ] }),
        /* @__PURE__ */ h.jsxs("div", { className: "summary-grid", "aria-label": "采集统计", children: [
          /* @__PURE__ */ h.jsxs("div", { children: [
            /* @__PURE__ */ h.jsx("strong", { children: Pa }),
            /* @__PURE__ */ h.jsx("span", { children: "已完成" })
          ] }),
          /* @__PURE__ */ h.jsxs("div", { children: [
            /* @__PURE__ */ h.jsx("strong", { children: Rt }),
            /* @__PURE__ */ h.jsx("span", { children: "失败" })
          ] }),
          /* @__PURE__ */ h.jsxs("div", { children: [
            /* @__PURE__ */ h.jsx("strong", { children: Xl.needsHuman }),
            /* @__PURE__ */ h.jsx("span", { children: "人工处理" })
          ] })
        ] }),
        xl.blockedReason && /* @__PURE__ */ h.jsx("p", { className: "blocked-reason", children: xl.blockedReason })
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
        /* @__PURE__ */ h.jsx("div", { className: "field-list", "aria-live": "polite", children: Fl.map((X) => /* @__PURE__ */ h.jsxs("article", { className: "field-row", children: [
          /* @__PURE__ */ h.jsxs("div", { className: "field-content", children: [
            /* @__PURE__ */ h.jsx("span", { className: "field-name", children: X.name }),
            /* @__PURE__ */ h.jsx("strong", { className: X.value ? void 0 : "muted", children: X.valueLabel })
          ] }),
          /* @__PURE__ */ h.jsxs("div", { className: "field-meta", children: [
            /* @__PURE__ */ h.jsx("span", { className: "field-status", children: X.status }),
            X.evidence && /* @__PURE__ */ h.jsx("small", { children: X.evidence })
          ] })
        ] }, X.key)) })
      ] }),
      /* @__PURE__ */ h.jsxs("section", { className: "collection-card controls-card", "aria-label": "任务控制", children: [
        /* @__PURE__ */ h.jsx("div", { className: "control-row", children: b ? /* @__PURE__ */ h.jsxs(h.Fragment, { children: [
          /* @__PURE__ */ h.jsx("button", { type: "button", onClick: () => {
            b.onPause();
          }, disabled: !b.canPause || fl, children: "暂停" }),
          /* @__PURE__ */ h.jsx("button", { type: "button", onClick: () => {
            b.onResume();
          }, disabled: !b.canResume || fl, children: "继续" }),
          /* @__PURE__ */ h.jsx("button", { type: "button", className: "danger-control", onClick: () => {
            b.onStop();
          }, disabled: !b.canStop || fl, children: "停止" })
        ] }) : /* @__PURE__ */ h.jsxs(h.Fragment, { children: [
          /* @__PURE__ */ h.jsx("button", { type: "button", onClick: () => {
            ja("pauseAndTakeOver");
          }, disabled: !Xt.pause || fl, children: "暂停并接管" }),
          /* @__PURE__ */ h.jsx("button", { type: "button", onClick: () => {
            ja("rerunCurrent");
          }, disabled: !Xt.rerun || fl, children: "从当前人物重新执行" }),
          /* @__PURE__ */ h.jsx("button", { type: "button", className: "danger-control", onClick: () => {
            ja("endTask");
          }, disabled: !Xt.end || fl, children: "结束任务" })
        ] }) }),
        Q === "PAUSED" && !b && /* @__PURE__ */ h.jsx("p", { className: "control-hint", children: "右侧页面已交给你；重新执行会从当前人物的规范主页开始。" }),
        b && Q === "PAUSED" && /* @__PURE__ */ h.jsx("p", { className: "control-hint", children: "已在当前动作边界暂停；点「继续」从断点接着采。" })
      ] }),
      b && /* @__PURE__ */ h.jsxs("section", { className: "collection-card log-card", "aria-labelledby": "log-title", children: [
        /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
          /* @__PURE__ */ h.jsx(fi, { size: 15 }),
          /* @__PURE__ */ h.jsx("span", { children: "执行过程" })
        ] }),
        /* @__PURE__ */ h.jsx("h2", { id: "log-title", children: "执行日志" }),
        /* @__PURE__ */ h.jsx("div", { className: "execution-log", "aria-live": "polite", "aria-label": "执行日志列表", children: r.length === 0 ? /* @__PURE__ */ h.jsx("p", { className: "empty-state", children: "开始采集后，每一步都会显示在这里。" }) : r.slice(0, 12).map((X, Ze) => /* @__PURE__ */ h.jsxs("article", { className: "log-row", children: [
          /* @__PURE__ */ h.jsx("span", { className: "log-time", children: xv(X.at) }),
          /* @__PURE__ */ h.jsx("span", { className: "log-note", children: X.note ?? X.step ?? "—" }),
          /* @__PURE__ */ h.jsx("span", { className: "log-status", children: X.status ?? "" })
        ] }, `${X.at}-${Ze}`)) })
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
          gl.length > 8 && /* @__PURE__ */ h.jsx("button", { type: "button", className: "view-all-button", onClick: () => Xe((X) => !X), children: Ma ? "收起" : `查看全部（${gl.length}）` })
        ] }),
        /* @__PURE__ */ h.jsx("div", { className: "recent-results", "aria-live": "polite", children: gl.length === 0 ? /* @__PURE__ */ h.jsx("p", { className: "empty-state", children: "完成采集后，结果会显示在这里。" }) : (Ma ? gl : gl.slice(0, 8)).map((X) => /* @__PURE__ */ h.jsxs("article", { className: "result-row", children: [
          /* @__PURE__ */ h.jsxs("div", { children: [
            /* @__PURE__ */ h.jsx("strong", { children: X.name }),
            /* @__PURE__ */ h.jsx("span", { children: X.company })
          ] }),
          /* @__PURE__ */ h.jsx("span", { className: "result-status", children: X.status })
        ] }, X.recordId)) })
      ] })
    ] })
  ] });
}
function Sv({ account: f, avatarSrc: y }) {
  const b = f.avatarAvailable ? y(f) : null, [r, M] = ll.useState(!1);
  return ll.useEffect(() => {
    M(!1);
  }, [b]), !b || r ? /* @__PURE__ */ h.jsx("div", { className: "account-avatar-fallback", children: /* @__PURE__ */ h.jsx(Jd, { size: 20 }) }) : /* @__PURE__ */ h.jsx(
    "img",
    {
      className: "account-avatar",
      src: b,
      alt: "当前登录账号头像",
      loading: "eager",
      onError: () => M(!0)
    }
  );
}
function Ev({
  bridge: f,
  copy: y,
  onBeginLogin: b,
  onFocusBrowser: r,
  disabled: M = !1,
  unavailableNote: H,
  eyebrow: L = "领英 · 系统浏览器",
  headerSlot: W,
  statusLabel: U
}) {
  const N = Wd(f.status) ?? "UNPAIRED";
  return /* @__PURE__ */ h.jsxs("aside", { className: "guided-panel", "aria-label": "采集任务面板", children: [
    /* @__PURE__ */ h.jsxs("header", { className: "panel-header collection-header", children: [
      W,
      /* @__PURE__ */ h.jsxs("div", { className: "panel-header-title-row", children: [
        /* @__PURE__ */ h.jsxs("div", { children: [
          /* @__PURE__ */ h.jsx("span", { className: "eyebrow", children: L }),
          /* @__PURE__ */ h.jsx("h1", { children: "领英采集工作台" })
        ] }),
        /* @__PURE__ */ h.jsx("div", { className: "header-actions", children: /* @__PURE__ */ h.jsx("span", { className: "collection-status", children: U ?? iv(N) }) })
      ] })
    ] }),
    /* @__PURE__ */ h.jsx("div", { className: "collection-panel-body login-assistant-body", children: /* @__PURE__ */ h.jsxs("section", { className: "collection-card task-card login-assistant-card", "aria-labelledby": "browser-login-title", children: [
      /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
        /* @__PURE__ */ h.jsx(Zm, { size: 16 }),
        /* @__PURE__ */ h.jsx("span", { children: "登录助手" })
      ] }),
      /* @__PURE__ */ h.jsx("h2", { id: "browser-login-title", children: y.heading }),
      /* @__PURE__ */ h.jsx("p", { children: y.description }),
      /* @__PURE__ */ h.jsx("ol", { className: "login-steps", children: y.steps.map((G) => /* @__PURE__ */ h.jsx("li", { children: G }, G)) }),
      y.primaryLabel && /* @__PURE__ */ h.jsx("button", { type: "button", className: "start-collection-button", onClick: b, disabled: M, children: y.primaryLabel }),
      y.secondaryLabel && /* @__PURE__ */ h.jsx("button", { type: "button", className: "secondary-browser-button", onClick: r, disabled: M, children: y.secondaryLabel }),
      H && /* @__PURE__ */ h.jsx("p", { className: "readonly-note", children: H })
    ] }) })
  ] });
}
function xv(f) {
  const y = new Date(f);
  if (Number.isNaN(y.getTime())) return "--:--:--";
  const b = (r) => String(r).padStart(2, "0");
  return `${b(y.getHours())}:${b(y.getMinutes())}:${b(y.getSeconds())}`;
}
function Wd(f) {
  return typeof f == "string" && f.trim() !== "" ? f : null;
}
function oi(f) {
  return typeof f == "number" && Number.isFinite(f) && f >= 0 ? f : 0;
}
function Av(f) {
  const y = new Date(f);
  if (Number.isNaN(y.getTime())) return "时间未知";
  const b = (r) => String(r).padStart(2, "0");
  return `${b(y.getMonth() + 1)}/${b(y.getDate())} ${b(y.getHours())}:${b(y.getMinutes())}`;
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
function Tv(f = globalThis) {
  const y = f.chrome?.runtime;
  return !y || typeof y.sendMessage != "function" ? null : (b) => y.sendMessage(b);
}
function Nv(f) {
  if (!qe(f)) return Cf;
  const y = qe(f.counts) ? f.counts : {}, b = typeof f.status == "string" ? f.status : "IDLE";
  return {
    status: ["IDLE", "RUNNING", "PAUSED", "BLOCKED", "COMPLETED", "STOPPED"].includes(b) ? b : "IDLE",
    currentStep: Wl(f.currentStep),
    currentStepLabel: Wl(f.currentStepLabel),
    currentProfileUrl: Wl(f.currentProfileUrl),
    counts: {
      target: Ge(y.target),
      completed: Ge(y.completed),
      failed: Ge(y.failed),
      blocked: Ge(y.blocked)
    },
    blockedReason: Wl(f.blockedReason),
    blockedLabel: Wl(f.blockedLabel),
    notice: Wl(f.notice),
    quota: {
      used: Ge(qe(f.quota) ? f.quota.used : 0),
      limit: Ge(qe(f.quota) ? f.quota.limit : 0)
    },
    records: (Array.isArray(f.records) ? f.records : []).filter(qe).map((r) => ({
      profileUrl: Wl(r.profileUrl) ?? "",
      fullName: Wl(r.fullName),
      headline: Wl(r.headline),
      currentTitle: Wl(r.currentTitle),
      currentCompany: Wl(r.currentCompany),
      location: Wl(r.location),
      presentConfirmed: r.presentConfirmed === !0,
      collectedAt: Wl(r.collectedAt)
    })),
    log: (Array.isArray(f.log) ? f.log : []).filter(qe).map((r) => ({
      at: Wl(r.at) ?? "",
      step: Wl(r.step),
      status: Wl(r.status),
      note: Wl(r.note)
    }))
  };
}
function zv(f) {
  const y = async (b) => {
    try {
      return Nv(await f(b));
    } catch {
      return Cf;
    }
  };
  return {
    getState: () => y({ type: "AIVOYA_GET_STATE" }),
    start: (b, r) => y({ type: "AIVOYA_TASK_START", input: { targetCount: b, ...r ? { keyword: r } : {} } }),
    pause: () => y({ type: "AIVOYA_TASK_PAUSE" }),
    resume: () => y({ type: "AIVOYA_TASK_RESUME" }),
    stop: () => y({ type: "AIVOYA_TASK_STOP" })
  };
}
function _v(f, y = 1e3) {
  const [b, r] = ll.useState(Cf), M = ll.useRef(!0), H = ll.useCallback((L) => {
    M.current && r(L);
  }, []);
  return ll.useEffect(() => {
    if (M.current = !0, !f) return () => {
      M.current = !1;
    };
    f.getState().then(H);
    const L = setInterval(() => {
      f.getState().then(H);
    }, y);
    return () => {
      M.current = !1, clearInterval(L);
    };
  }, [f, y, H]), { state: b, apply: H };
}
const Ov = {
  IDLE: "等待开始",
  RUNNING: "正在采集",
  PAUSED: "已暂停",
  BLOCKED: "需要人工处理",
  COMPLETED: "已完成",
  STOPPED: "已停止"
};
function Uv(f) {
  return Ov[f] ?? f;
}
function Dv(f) {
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
    currentContact: f.currentProfileUrl ? { fullName: Mv(f) ?? f.currentProfileUrl } : null,
    currentRecord: f.records.length > 0 ? Rv(f.records[0]) : null,
    recentResults: f.records.map(jv),
    // COMPLETED/STOPPED（面板侧显示为 CANCELLED）不能落回 'START'：那会让已经跑完的
    // 任务重新显示「下一步：填写条件并开始」，和进度条 100%、计数已完成互相矛盾。
    // RESULTS_CONTEXT 是 view-model.ts 里已有的「查看采集结果」文案，直接复用。
    safeNextStep: f.status === "BLOCKED" ? "USER_REVIEW" : f.status === "RUNNING" ? "CONTINUE" : f.status === "COMPLETED" || f.status === "STOPPED" ? "RESULTS_CONTEXT" : "START"
  };
}
function Mv(f) {
  return f.records.find((b) => b.profileUrl === f.currentProfileUrl)?.fullName ?? null;
}
function Rv(f) {
  return {
    fullName: f.fullName ?? null,
    title: f.currentTitle ?? null,
    companyName: f.currentCompany ?? null,
    linkedinUrl: f.profileUrl,
    sourceUrl: f.profileUrl,
    collectedAt: f.collectedAt ?? null
  };
}
function jv(f) {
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
const Mf = "aivoyaDetailPanelCollapsed";
function Fd(f) {
  return f.chrome?.storage?.local ?? null;
}
let Id = !1;
async function Cv(f = globalThis) {
  const y = Fd(f);
  if (!y) return Id;
  try {
    const r = (await y.get(Mf))?.[Mf];
    return typeof r == "boolean" ? r : !1;
  } catch {
    return !1;
  }
}
async function Hv(f, y = globalThis) {
  const b = Fd(y);
  if (!b) {
    Id = f;
    return;
  }
  try {
    await b.set({ [Mf]: f });
  } catch {
  }
}
const Rf = "aivoyaLayoutMode", ri = "OVERLAY", Lv = {
  SIDE_PANEL: "方向一 · 浏览器原生侧边栏",
  OVERLAY: "方向二 · 悬浮层（不推页面）",
  FORCE_CSS: "方向三 · 推页面 + 强改 CSS（脆弱）",
  POPUP: "方向四 · 独立弹窗（可拖动缩放，不遮挡）"
}, Bv = ["SIDE_PANEL", "OVERLAY", "FORCE_CSS", "POPUP"];
function Yv(f) {
  return typeof f == "string" && Bv.includes(f);
}
function Pd(f) {
  return f.chrome?.storage?.local ?? null;
}
let l0 = ri;
async function t0(f = globalThis) {
  const y = Pd(f);
  if (!y) return l0;
  try {
    const r = (await y.get(Rf))?.[Rf];
    return Yv(r) ? r : ri;
  } catch {
    return ri;
  }
}
async function a0(f, y = globalThis) {
  const b = Pd(y);
  if (!b) {
    l0 = f;
    return;
  }
  try {
    await b.set({ [Rf]: f });
  } catch {
  }
}
const qv = {
  AUTHENTICATED: "已登录",
  LOGIN_REQUIRED: "等待登录",
  SECURITY_CHECK: "等待你完成安全验证",
  UNKNOWN: kd
}, Gv = {
  AUTHENTICATED: "AUTHENTICATED",
  LOGIN_REQUIRED: "WAITING_FOR_LOGIN",
  SECURITY_CHECK: "SECURITY_CHECK",
  UNKNOWN: "UNKNOWN"
};
function Xv(f = globalThis) {
  const y = f.AivoyaAuthState;
  if (!y || typeof y.observe != "function") return { status: "UNKNOWN", profileUrl: null };
  try {
    return y.observe(f.document, f.location.href, null);
  } catch {
    return { status: "UNKNOWN", profileUrl: null };
  }
}
function Qv(f, y) {
  const r = f.status === "AUTHENTICATED" && f.account ? f.account : null;
  return {
    runtime: {
      schemaVersion: 3,
      updatedAt: y,
      executionMode: "BROWSER_BRIDGE",
      browser: {
        status: qv[f.status],
        currentUrl: f.profileUrl,
        needsHuman: f.status === "SECURITY_CHECK"
      },
      account: r ? {
        fullName: Ia(r.fullName),
        headline: Ia(r.headline),
        title: Ia(r.title),
        companyName: Ia(r.companyName),
        location: Ia(r.location),
        profileUrl: f.profileUrl,
        sourceUrl: f.profileUrl,
        observedAt: y,
        avatarUrl: Ia(r.avatarUrl),
        avatarAvailable: Ia(r.avatarUrl) !== null,
        avatarContentType: null
      } : null,
      browserBridge: {
        status: Gv[f.status],
        paired: !0,
        profileUrl: f.profileUrl,
        observedAt: y,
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
function Ia(f) {
  return typeof f == "string" && f.trim() !== "" ? f.trim() : null;
}
const Zv = 3e3, Vv = 5, Kd = {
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
}, Kv = {
  LOGIN_REQUIRED: "等待你登录",
  SECURITY_CHECK: "等待你完成安全验证",
  UNKNOWN: "页面状态待确认"
};
function wv(f = window) {
  try {
    const y = new URL(f.location.href);
    if (!/^\/search\/results\/people\/?/u.test(y.pathname)) return null;
    const b = [], r = y.searchParams.get("keywords");
    r && b.push(`关键词「${r}」`);
    const M = y.searchParams.get("title");
    M && b.push(`职位「${M}」`);
    const H = y.searchParams.get("geoUrn") ?? y.searchParams.get("location");
    return H && b.push(`地区「${H}」`), b.length > 0 ? b.join(" · ") : "当前候选列表页（未识别到具体关键词）";
  } catch {
    return null;
  }
}
function Jv({
  onDetailCollapsedChange: f,
  observe: y = Xv,
  observeAsync: b,
  recheckIntervalMs: r = Zv,
  collector: M,
  pollIntervalMs: H = 1e3,
  layoutMode: L,
  onLayoutModeChange: W,
  detailCollapsed: U,
  forceDetailCollapsed: N = !1
}) {
  const [G, C] = ll.useState(() => b ? { status: "UNKNOWN", profileUrl: null } : y()), [dl, Ll] = ll.useState(() => (/* @__PURE__ */ new Date()).toISOString()), [jl, xl] = ll.useState(null), [Al, Bl] = ll.useState(ri), lt = L ?? Al, [Ol, Xl] = ll.useState(!1), Fl = U ?? Ol, gl = N || Fl;
  ll.useEffect(() => {
    if (L !== void 0) return;
    let s = !0;
    return t0().then((A) => {
      s && Bl(A);
    }), () => {
      s = !1;
    };
  }, [L]), ll.useEffect(() => {
    if (U !== void 0) return;
    let s = !0;
    return Cv().then((A) => {
      s && Xl(A);
    }), () => {
      s = !1;
    };
  }, [U]);
  const Q = ll.useCallback((s) => {
    if (W) {
      W(s);
      return;
    }
    Bl(s), a0(s);
  }, [W]), Yl = ll.useCallback(() => {
    const s = !Fl;
    f?.(s), U === void 0 && (Xl(s), Hv(s));
  }, [Fl, f, U]), Cl = ll.useCallback(() => {
    if (b) {
      b().then((s) => {
        C(s), Ll((/* @__PURE__ */ new Date()).toISOString());
      });
      return;
    }
    C(y()), Ll((/* @__PURE__ */ new Date()).toISOString());
  }, [y, b]);
  ll.useEffect(() => {
    Cl();
  }, [Cl]), ll.useEffect(() => {
    const s = window.setInterval(Cl, r);
    return () => window.clearInterval(s);
  }, [Cl, r]), ll.useEffect(() => {
    const s = () => Cl();
    return window.addEventListener("aivoya:route-change", s), () => window.removeEventListener("aivoya:route-change", s);
  }, [Cl]);
  const Ql = ll.useMemo(() => {
    if (M !== void 0) return M;
    const s = Tv();
    return s ? zv(s) : null;
  }, [M]), { state: ul, apply: pl } = _v(Ql, H), Zl = ll.useMemo(() => Ql ? {
    canStart: ul.status !== "RUNNING" && ul.status !== "PAUSED",
    canPause: ul.status === "RUNNING",
    canResume: ul.status === "PAUSED",
    canStop: ul.status === "RUNNING" || ul.status === "PAUSED",
    onStart: (s, A) => {
      const O = A.trim();
      return xl(O ? `关键词「${O}」（自动搜索）` : wv()), Ql.start(s, O).then(pl);
    },
    onPause: () => Ql.pause().then(pl),
    onResume: () => Ql.resume().then(pl),
    onStop: () => Ql.stop().then(pl)
  } : null, [Ql, ul.status, pl]), nt = Qv(G, dl), Il = {
    ...nt.runtime,
    ...Dv(ul)
  }, E = { ...nt, runtime: Il }, _ = $d(Il, { hasController: !1 }), Y = /* @__PURE__ */ h.jsxs("div", { className: "panel-brand", children: [
    /* @__PURE__ */ h.jsx("span", { className: "panel-brand-mark", "aria-hidden": "true", children: "A" }),
    /* @__PURE__ */ h.jsx("span", { className: "panel-brand-name", children: "Aivoya" }),
    /* @__PURE__ */ h.jsxs("label", { className: "layout-mode-picker", children: [
      /* @__PURE__ */ h.jsx("span", { className: "sr-only", children: "布局方案" }),
      /* @__PURE__ */ h.jsx(
        "select",
        {
          "aria-label": "布局方案",
          value: lt,
          onChange: (s) => Q(s.target.value),
          children: Object.entries(Lv).map(([s, A]) => /* @__PURE__ */ h.jsx("option", { value: s, children: A }, s))
        }
      )
    ] })
  ] }), il = G.status === "AUTHENTICATED" ? Zl : null;
  return /* @__PURE__ */ h.jsxs("div", { className: "panel-shell", children: [
    /* @__PURE__ */ h.jsx(
      kv,
      {
        detailCollapsed: gl,
        onToggleDetail: Yl,
        status: ul.status,
        needsHuman: _.needsHuman,
        completed: ul.counts.completed,
        target: ul.counts.target,
        controls: il
      }
    ),
    /* @__PURE__ */ h.jsx("div", { className: `panel-detail${gl ? " is-collapsed" : ""}`, "aria-hidden": gl, inert: gl, children: G.status === "AUTHENTICATED" ? /* @__PURE__ */ h.jsx(
      bv,
      {
        state: E,
        view: _,
        controller: null,
        liveControls: Zl,
        liveLog: ul.log,
        statusLabelOverride: Ql ? Uv(ul.status) : null,
        eyebrow: "领英 · 浏览器扩展",
        headerSlot: Y,
        showFocusControls: !1,
        roundSearchLabel: jl,
        readonlyNote: "采集控制器尚未接入；当前面板只读取本页公开信息，不执行任何操作。",
        avatarSrc: (s) => s.avatarUrl
      }
    ) : /* @__PURE__ */ h.jsx(
      Ev,
      {
        bridge: _.bridge,
        copy: Kd[G.status] ?? Kd.UNKNOWN,
        statusLabel: Kv[G.status],
        eyebrow: "领英 · 浏览器扩展",
        headerSlot: Y,
        unavailableNote: "扩展不会代替你输入账号、点击登录或处理验证码。"
      }
    ) })
  ] });
}
function kv({ detailCollapsed: f, onToggleDetail: y, status: b, needsHuman: r, completed: M, target: H, controls: L }) {
  const W = $v(b, r), U = b === "PAUSED", N = L !== null && (U ? L.canResume : L.canStart), G = U ? "快捷继续采集" : "快捷开始采集", C = () => {
    if (L) {
      if (U) {
        L.onResume();
        return;
      }
      L.onStart(Vv, "");
    }
  };
  return /* @__PURE__ */ h.jsxs("aside", { className: "panel-rail", "aria-label": "快捷导航", children: [
    /* @__PURE__ */ h.jsxs(
      "button",
      {
        type: "button",
        className: "rail-brand",
        onClick: y,
        title: f ? "展开详情面板" : "折叠详情面板",
        "aria-label": f ? "展开详情面板" : "折叠详情面板",
        "aria-expanded": !f,
        children: [
          /* @__PURE__ */ h.jsx("span", { className: "rail-brand-mark", "aria-hidden": "true", children: "A" }),
          f ? /* @__PURE__ */ h.jsx(Jm, { size: 14 }) : /* @__PURE__ */ h.jsx(Km, { size: 14 })
        ]
      }
    ),
    /* @__PURE__ */ h.jsxs("div", { className: "rail-controls", children: [
      /* @__PURE__ */ h.jsx("button", { type: "button", className: "rail-button", onClick: C, disabled: !N, title: G, "aria-label": G, children: /* @__PURE__ */ h.jsx(Fm, { size: 15 }) }),
      /* @__PURE__ */ h.jsx("button", { type: "button", className: "rail-button", onClick: () => {
        L?.onPause();
      }, disabled: !L?.canPause, title: "快捷暂停采集", "aria-label": "快捷暂停采集", children: /* @__PURE__ */ h.jsx($m, { size: 15 }) }),
      /* @__PURE__ */ h.jsx("button", { type: "button", className: "rail-button rail-button-danger", onClick: () => {
        L?.onStop();
      }, disabled: !L?.canStop, title: "快捷停止采集", "aria-label": "快捷停止采集", children: /* @__PURE__ */ h.jsx(tv, { size: 15 }) })
    ] }),
    /* @__PURE__ */ h.jsx("span", { className: `rail-status-dot ${W.className}`, role: "status", "aria-label": W.label, title: W.label }),
    /* @__PURE__ */ h.jsxs("span", { className: "rail-progress", "aria-label": `采集进度 ${M} / ${H}`, children: [
      /* @__PURE__ */ h.jsx("strong", { children: M }),
      /* @__PURE__ */ h.jsx("em", { "aria-hidden": "true", children: "/" }),
      /* @__PURE__ */ h.jsx("em", { children: H })
    ] })
  ] });
}
function $v(f, y) {
  return f === "BLOCKED" ? { className: "is-blocked", label: "已阻断，需要人工处理" } : y ? { className: "is-needs-human", label: "需要人工处理" } : f === "RUNNING" ? { className: "is-running", label: "正在采集" } : { className: "is-idle", label: "空闲" };
}
const Wv = ':host{--background: 40 23% 94%;--foreground: 0 0% 9%;--primary: 205 90% 40%;--secondary: 40 23% 94%;--muted-foreground: 0 0% 40%;--border: 0 0% 0%;--ring: 205 90% 40%;--radius: .5rem;--sand-50: #f4f2ee;--sand-100: rgba(0, 0, 0, .06);--sand-200: rgba(0, 0, 0, .08);--sand-300: rgba(0, 0, 0, .15);--sand-600: rgba(0, 0, 0, .6);--sand-700: rgba(0, 0, 0, .75);--sand-800: rgba(0, 0, 0, .9);--pine-950: #004182;--pine-900: #004182;--pine-800: rgba(0, 0, 0, .9);--pine-700: #0a66c2;--pine-600: #0a66c2;--pine-100: #e5f0fb;--pine-50: #f0f7fd;--amber-500: #d98e2b;--amber-100: #fff4df;--amber-700: #79500f;--red-100: #fbefed;--red-700: #8b2f28;--font-display: -apple-system, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;--font-sans: -apple-system, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;--font-mono: "IBM Plex Mono", ui-monospace, monospace;all:initial;display:block;font-family:var(--font-sans);font-size:14px;line-height:normal;color:var(--sand-800);text-align:left;direction:ltr}*,*:before,*:after{box-sizing:border-box}button,input,select,textarea{font:inherit;color:inherit;margin:0}button{cursor:pointer}button:disabled{cursor:default}button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid rgba(217,142,43,.6);outline-offset:2px}h1,h2,p,ol,ul{margin:0}img{max-width:100%}.panel-shell{display:flex;flex-direction:row;width:100%;height:100%;overflow:hidden;background:var(--sand-50)}.panel-rail{flex:0 0 56px;display:flex;flex-direction:column;align-items:center;gap:14px;width:56px;height:100%;padding:14px 0;border-right:1px solid var(--sand-200);background:#fff}.rail-brand{display:flex;flex-direction:column;align-items:center;gap:4px;padding:4px;border:0;border-radius:10px;color:var(--pine-700);background:transparent}.rail-brand:hover{background:var(--pine-50)}.rail-brand-mark{display:grid;place-items:center;width:26px;height:26px;border-radius:8px;color:var(--pine-950);background:var(--amber-500);font:800 13px var(--font-display)}.rail-controls{display:grid;gap:6px}.rail-button{display:grid;place-items:center;width:36px;height:32px;border:1px solid var(--sand-300);border-radius:8px;color:var(--pine-700);background:#fff}.rail-button:hover:not(:disabled){background:var(--pine-50)}.rail-button:disabled{opacity:.4}.rail-button.rail-button-danger{color:var(--red-700)}.rail-status-dot{display:block;width:9px;height:9px;border-radius:999px;background:var(--sand-300)}.rail-status-dot.is-idle{background:#9aa0a6}.rail-status-dot.is-running{background:var(--pine-600);animation:rail-pulse 1.6s ease-in-out infinite}.rail-status-dot.is-needs-human{background:var(--amber-500)}.rail-status-dot.is-blocked{background:var(--red-700)}@keyframes rail-pulse{0%,to{box-shadow:0 0 #0a66c273}50%{box-shadow:0 0 0 5px #0a66c200}}.rail-progress{display:flex;flex-direction:column;align-items:center;gap:1px;margin-top:auto;color:var(--sand-700);font:600 11px var(--font-mono);line-height:1.1}.rail-progress em{color:var(--sand-600);font-size:9px;font-style:normal}.panel-detail{flex:1 1 auto;min-width:0;overflow:hidden;transition:flex-basis .15s ease,opacity .15s ease}.panel-detail.is-collapsed{flex:0 0 0;width:0;opacity:0;pointer-events:none}.guided-panel{display:grid;grid-template-rows:auto minmax(0,1fr);min-width:0;height:100%;background:transparent}.panel-header{display:flex;flex-direction:column;gap:10px;padding:16px 24px;border-bottom:1px solid var(--sand-200)}.panel-header-title-row{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;min-width:0}.panel-header-title-row>div{min-width:0;overflow:hidden}.eyebrow{display:block;overflow:hidden;color:var(--sand-600);font:600 10px var(--font-mono);letter-spacing:.12em;text-overflow:ellipsis;white-space:nowrap}.panel-header h1{margin-top:5px;overflow:hidden;color:var(--sand-800);font:700 20px var(--font-display);letter-spacing:-.01em;text-overflow:ellipsis;white-space:nowrap}.collection-status{flex:0 0 auto;padding:4px 10px;border:1px solid var(--sand-200);border-radius:999px;color:var(--pine-700);background:var(--pine-50);font-size:11px;white-space:nowrap;cursor:default}.collection-status.is-done{color:var(--pine-950);background:var(--pine-100);border-color:var(--pine-600);font-weight:650}.header-actions{display:flex;align-items:center;gap:7px}.focus-login,.focus-exit{padding:5px 8px;border:1px solid var(--pine-700);border-radius:999px;color:var(--pine-700);background:#fff;font-size:10px;font-weight:650;white-space:nowrap}.focus-login:hover,.focus-exit:hover{background:#0a66c214}.focus-exit{color:var(--red-700);border-color:var(--red-700)}.focus-exit:hover{background:var(--red-100)}.panel-brand{display:flex;align-items:center;gap:8px;width:100%}.panel-brand-mark{flex:0 0 auto;display:grid;place-items:center;width:26px;height:26px;border-radius:8px;color:var(--pine-950);background:var(--amber-500);font:800 13px var(--font-display)}.panel-brand-name{flex:0 0 auto;color:var(--pine-700);font:700 12px var(--font-display);letter-spacing:.02em}.layout-mode-picker{flex:1 1 auto;min-width:0;margin-left:auto}.layout-mode-picker select{width:100%;height:26px;padding:0 6px;border:1px solid var(--sand-300);border-radius:7px;color:var(--sand-700);background:var(--sand-50);font-size:10px}.collection-panel-body{min-height:0;overflow:auto;padding:22px 24px 24px}.collection-card{margin-bottom:8px;border:1px solid var(--sand-200);border-radius:8px;background:#fff}.collection-card:last-child{margin-bottom:0}.collection-card-heading{display:flex;align-items:center;gap:7px;color:var(--pine-700);font-size:11px;font-weight:650;letter-spacing:.02em}.task-card{padding:16px}.task-card h2,.account-card h2,.recent-card h2{margin-top:7px;color:var(--sand-800);font:650 16px var(--font-display)}.task-card p{margin-top:5px;color:var(--sand-600);font-size:12px}progress{width:100%;height:6px;margin:14px 0 7px;border:0;border-radius:99px;overflow:hidden;background:var(--sand-200);-moz-appearance:none;appearance:none;-webkit-appearance:none}progress::-webkit-progress-bar{background:var(--sand-200)}progress::-webkit-progress-value{border-radius:99px;background:var(--pine-600)}.progress-meta{display:flex;justify-content:space-between;color:var(--sand-600);font:11px var(--font-mono)}.summary-grid{display:grid;grid-template-columns:repeat(3,1fr);margin-top:13px;border-top:1px solid var(--sand-200)}.summary-grid div{display:flex;flex-direction:column;gap:3px;padding:10px 8px 0}.summary-grid div:first-child{padding-left:0}.summary-grid div:last-child{padding-right:0}.summary-grid div+div{border-left:1px solid var(--sand-200)}.summary-grid strong{color:var(--pine-800);font:700 18px var(--font-display)}.summary-grid span{color:var(--sand-600);font-size:10px}.account-card{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr);gap:11px;align-items:start;padding:14px 15px}.account-avatar-fallback{display:grid;place-items:center;width:42px;height:42px;border:1px solid var(--pine-100);border-radius:10px;color:var(--pine-600);background:var(--pine-50)}.account-avatar{display:block;width:42px;height:42px;border:1px solid var(--sand-200);border-radius:10px;-o-object-fit:cover;object-fit:cover;background:var(--sand-100)}.account-copy{min-width:0;padding-right:50px}.account-copy h2{margin-top:5px;font-size:14px}.account-copy p{margin-top:3px;overflow:hidden;color:var(--sand-600);font-size:11px;line-height:1.45;text-overflow:ellipsis;white-space:nowrap}.account-observed{display:block;margin-top:5px;color:#00000073;font-size:10px}.browser-state{position:absolute;top:13px;right:13px;padding:3px 8px;border:1px solid var(--sand-200);border-radius:999px;color:var(--sand-600);background:var(--sand-100);font-size:10px;white-space:nowrap}.human-alert{position:absolute;right:13px;bottom:11px;display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border:1px solid #ecd3a8;border-radius:999px;color:var(--amber-700);background:var(--amber-100);font-size:10px}.fields-card{overflow:hidden}.section-heading.compact{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:14px 15px 12px}.section-heading h2{margin-top:5px;color:var(--sand-800);font:650 15px var(--font-display)}.field-note{color:var(--sand-600);font-size:10px;white-space:nowrap}.field-list,.recent-results{border-top:1px solid var(--sand-200)}.field-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;padding:10px 15px;border-bottom:1px solid var(--sand-100)}.field-row:last-child{border-bottom:0}.field-content{min-width:0}.field-name{display:block;margin-bottom:3px;color:var(--sand-600);font-size:10px}.field-content strong{display:block;overflow:hidden;color:var(--sand-800);font-size:12px;font-weight:600;text-overflow:ellipsis;white-space:nowrap}.field-content strong.muted{color:#00000059;font-weight:500}.field-meta{display:flex;flex-direction:column;align-items:flex-end;gap:4px}.field-meta small{max-width:110px;overflow:hidden;color:var(--sand-600);font-size:9px;text-overflow:ellipsis;white-space:nowrap}.field-status,.result-status{display:inline-flex;align-items:center;min-height:21px;padding:3px 7px;border:1px solid var(--sand-200);border-radius:999px;color:var(--sand-600);background:var(--sand-50);font-size:10px;white-space:nowrap}.recent-card{overflow:hidden}.view-all-button{padding:4px 9px;border:1px solid var(--pine-700);border-radius:999px;color:var(--pine-700);background:#fff;font-size:10px;font-weight:650;white-space:nowrap}.view-all-button:hover{background:#0a66c214}.empty-state{padding:18px 15px;color:var(--sand-600);font-size:11px;line-height:1.65}.result-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 15px;border-bottom:1px solid var(--sand-100)}.result-row:last-child{border-bottom:0}.result-row div{min-width:0}.result-row strong,.result-row span{display:block}.result-row strong{overflow:hidden;font-size:12px;text-overflow:ellipsis;white-space:nowrap}.result-row div span{margin-top:3px;color:var(--sand-600);font-size:10px}.collection-form{display:grid;gap:11px}.collection-field{display:grid;gap:6px;color:var(--sand-700);font-size:11px;font-weight:650}.collection-field input,.collection-field select{width:100%;height:34px;padding:0 9px;border:1px solid var(--sand-300);border-radius:8px;color:var(--sand-800);background:var(--sand-50);font-size:12px;font-weight:400}.collection-field input:focus,.collection-field select:focus{border-color:var(--pine-600);outline:2px solid rgba(10,102,194,.15)}.collection-field-row{display:grid;grid-template-columns:1fr 1fr;gap:9px}.scope-fieldset{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin:0;padding:9px;border:1px solid var(--sand-200);border-radius:8px;color:var(--sand-700);font-size:11px}.scope-fieldset legend{padding:0 4px;color:var(--sand-600);font-size:10px}.scope-fieldset label{display:flex;align-items:center;gap:5px}.scope-fieldset input{accent-color:var(--pine-600)}.scope-fieldset label.scope-option-disabled{color:var(--sand-600)}.scope-full-note{grid-column:1 / -1;margin:0;color:var(--sand-700);font-size:11px;font-weight:400;line-height:1.6}.scope-option-badge{padding:1px 5px;border-radius:999px;color:var(--amber-700);background:var(--amber-100);font-size:9px;font-weight:650;white-space:nowrap}.round-search-label{margin-top:6px;color:var(--sand-600);font-size:10px;line-height:1.5}.start-collection-button{min-height:36px;border:0;border-radius:999px;color:#fff;background:var(--pine-600);font-size:13px;font-weight:600}.start-collection-button:hover:not(:disabled){background:#004182}.start-collection-button:disabled{opacity:.45}.readonly-note,.control-hint{color:var(--sand-600);font-size:10px;line-height:1.5}.focus-note{margin-bottom:12px;padding:10px 11px;border:1px solid var(--sand-200);border-radius:8px;color:var(--sand-600);background:var(--amber-100);font-size:10px;line-height:1.55}.task-status-card{padding:15px}.task-status-card h2{margin-top:7px;color:var(--sand-800);font:650 16px var(--font-display)}.current-action{margin-top:5px;color:var(--pine-700);font-size:11px}.safe-next-step{margin-top:5px;color:var(--sand-600);font-size:10px}.blocked-reason{margin-top:10px;padding:8px 9px;border-radius:8px;color:var(--red-700);background:var(--red-100);font-size:11px;line-height:1.5}.controls-card{padding:12px 15px}.control-row{display:grid;gap:7px}.control-row button{min-height:31px;padding:5px 9px;border:1px solid var(--pine-700);border-radius:999px;color:var(--pine-700);background:#fff;font-size:11px;font-weight:650}.control-row button:hover:not(:disabled){background:#0a66c214}.control-row button:disabled{opacity:.42}.control-row .danger-control{color:var(--red-700);border-color:var(--red-700)}.control-row .danger-control:hover:not(:disabled){background:var(--red-100)}.control-hint{margin-top:8px}.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}.login-assistant-body{display:flex;min-height:0}.login-assistant-card{width:100%;padding:22px 18px}.login-assistant-card h2{margin-top:14px;color:var(--sand-800);font:650 20px var(--font-display)}.login-assistant-card>p{margin-top:9px;color:var(--sand-600);font-size:12px;line-height:1.65}.login-steps{display:grid;gap:10px;margin:22px 0;padding-left:22px;color:var(--sand-700);font-size:12px;line-height:1.55}.secondary-browser-button{width:100%;margin-top:9px;padding:10px 12px;border:1px solid var(--pine-700);border-radius:999px;color:var(--pine-700);background:#fff;font-size:12px;font-weight:650}.secondary-browser-button:hover:not(:disabled){background:#0a66c214}.secondary-browser-button:disabled{opacity:.45}@media(prefers-reduced-motion:reduce){*,*:before,*:after{transition-duration:.01ms!important}.rail-status-dot.is-running{animation:none}}.execution-log{border-top:1px solid var(--sand-200);max-height:208px;overflow-y:auto}.log-row{display:grid;grid-template-columns:58px 1fr auto;align-items:baseline;gap:8px;padding:7px 15px;border-bottom:1px solid var(--sand-100)}.log-row:last-child{border-bottom:0}.log-time{color:var(--sand-600);font-size:10px;font-variant-numeric:tabular-nums}.log-note{min-width:0;overflow:hidden;font-size:11px;line-height:1.5;text-overflow:ellipsis;white-space:nowrap}.log-status{color:var(--sand-600);font-size:10px;white-space:nowrap}', Fv = ["AUTHENTICATED", "LOGIN_REQUIRED", "SECURITY_CHECK", "UNKNOWN"];
function Iv(f) {
  return typeof f == "string" && Fv.includes(f);
}
function Pv(f) {
  if (typeof f != "object" || f === null) return !1;
  const y = f;
  return !(!Iv(y.status) || y.profileUrl !== null && typeof y.profileUrl != "string");
}
function e0(f = globalThis) {
  const y = f.chrome;
  return y?.tabs ? y : null;
}
const Gn = { status: "UNKNOWN", profileUrl: null };
async function l1(f = globalThis) {
  const y = e0(f);
  if (!y) return Gn;
  let b;
  try {
    const [r] = await y.tabs.query({ active: !0, currentWindow: !0 });
    if (b = r?.url?.startsWith("https://www.linkedin.com/") ? r : void 0, !b) {
      const [M] = await y.tabs.query({ url: "https://www.linkedin.com/*" });
      b = M;
    }
  } catch {
    return Gn;
  }
  if (!b?.id) return Gn;
  try {
    const r = await y.tabs.sendMessage(b.id, { type: "AIVOYA_AUTH_STATE_READ" });
    return Pv(r) ? r : Gn;
  } catch {
    return Gn;
  }
}
function t1() {
  const f = document.getElementById("root");
  if (!f) return;
  const y = document.createElement("div");
  y.style.cssText = "position:fixed;inset:0;width:100%;height:100%", f.appendChild(y);
  const b = y.attachShadow({ mode: "open" }), r = document.createElement("style");
  r.textContent = Wv;
  const M = document.createElement("div");
  M.id = "aivoya-sidepanel-root", M.style.height = "100%", b.append(r, M), jm.createRoot(M).render(/* @__PURE__ */ h.jsx(
    Jv,
    {
      observeAsync: () => l1(),
      layoutMode: n0.mode,
      onLayoutModeChange: (L) => {
        a0(L);
      }
    }
  ));
}
function a1() {
  const f = e0();
  f && (f.tabs.onActivated.addListener(() => {
    window.dispatchEvent(new CustomEvent("aivoya:route-change"));
  }), f.tabs.onUpdated.addListener((y, b) => {
    b.status === "complete" && window.dispatchEvent(new CustomEvent("aivoya:route-change"));
  }));
}
const n0 = { mode: "SIDE_PANEL" };
async function e1() {
  n0.mode = await t0(), t1(), a1();
}
e1();
export {
  l1 as observeActiveLinkedInTab
};
