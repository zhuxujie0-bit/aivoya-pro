var zf = { exports: {} }, Bn = {};
var Rd;
function pm() {
  if (Rd) return Bn;
  Rd = 1;
  var c = /* @__PURE__ */ Symbol.for("react.transitional.element"), p = /* @__PURE__ */ Symbol.for("react.fragment");
  function E(s, R, j) {
    var L = null;
    if (j !== void 0 && (L = "" + j), R.key !== void 0 && (L = "" + R.key), "key" in R) {
      j = {};
      for (var ll in R)
        ll !== "key" && (j[ll] = R[ll]);
    } else j = R;
    return R = j.ref, {
      $$typeof: c,
      type: s,
      key: L,
      ref: R !== void 0 ? R : null,
      props: j
    };
  }
  return Bn.Fragment = p, Bn.jsx = E, Bn.jsxs = E, Bn;
}
var Cd;
function gm() {
  return Cd || (Cd = 1, zf.exports = pm()), zf.exports;
}
var h = gm(), Nf = { exports: {} }, Yn = {}, _f = { exports: {} }, Of = {};
var jd;
function bm() {
  return jd || (jd = 1, (function(c) {
    function p(b, _) {
      var q = b.length;
      b.push(_);
      l: for (; 0 < q; ) {
        var cl = q - 1 >>> 1, fl = b[cl];
        if (0 < R(fl, _))
          b[cl] = _, b[q] = fl, q = cl;
        else break l;
      }
    }
    function E(b) {
      return b.length === 0 ? null : b[0];
    }
    function s(b) {
      if (b.length === 0) return null;
      var _ = b[0], q = b.pop();
      if (q !== _) {
        b[0] = q;
        l: for (var cl = 0, fl = b.length, d = fl >>> 1; cl < d; ) {
          var z = 2 * (cl + 1) - 1, O = b[z], D = z + 1, Q = b[D];
          if (0 > R(O, q))
            D < fl && 0 > R(Q, O) ? (b[cl] = Q, b[D] = q, cl = D) : (b[cl] = O, b[z] = q, cl = z);
          else if (D < fl && 0 > R(Q, q))
            b[cl] = Q, b[D] = q, cl = D;
          else break l;
        }
      }
      return _;
    }
    function R(b, _) {
      var q = b.sortIndex - _.sortIndex;
      return q !== 0 ? q : b.id - _.id;
    }
    if (c.unstable_now = void 0, typeof performance == "object" && typeof performance.now == "function") {
      var j = performance;
      c.unstable_now = function() {
        return j.now();
      };
    } else {
      var L = Date, ll = L.now();
      c.unstable_now = function() {
        return L.now() - ll;
      };
    }
    var U = [], T = [], Z = 1, H = null, hl = 3, Yl = !1, _l = !1, ul = !1, ft = !1, Ml = typeof setTimeout == "function" ? setTimeout : null, jt = typeof clearTimeout == "function" ? clearTimeout : null, sl = typeof setImmediate < "u" ? setImmediate : null;
    function Vl(b) {
      for (var _ = E(T); _ !== null; ) {
        if (_.callback === null) s(T);
        else if (_.startTime <= b)
          s(T), _.sortIndex = _.expirationTime, p(U, _);
        else break;
        _ = E(T);
      }
    }
    function zl(b) {
      if (ul = !1, Vl(b), !_l)
        if (E(U) !== null)
          _l = !0, P || (P = !0, Nl());
        else {
          var _ = E(T);
          _ !== null && xl(zl, _.startTime - b);
        }
    }
    var P = !1, G = -1, Ol = 5, lt = -1;
    function $l() {
      return ft ? !0 : !(c.unstable_now() - lt < Ol);
    }
    function Ll() {
      if (ft = !1, P) {
        var b = c.unstable_now();
        lt = b;
        var _ = !0;
        try {
          l: {
            _l = !1, ul && (ul = !1, jt(G), G = -1), Yl = !0;
            var q = hl;
            try {
              t: {
                for (Vl(b), H = E(U); H !== null && !(H.expirationTime > b && $l()); ) {
                  var cl = H.callback;
                  if (typeof cl == "function") {
                    H.callback = null, hl = H.priorityLevel;
                    var fl = cl(
                      H.expirationTime <= b
                    );
                    if (b = c.unstable_now(), typeof fl == "function") {
                      H.callback = fl, Vl(b), _ = !0;
                      break t;
                    }
                    H === E(U) && s(U), Vl(b);
                  } else s(U);
                  H = E(U);
                }
                if (H !== null) _ = !0;
                else {
                  var d = E(T);
                  d !== null && xl(
                    zl,
                    d.startTime - b
                  ), _ = !1;
                }
              }
              break l;
            } finally {
              H = null, hl = q, Yl = !1;
            }
            _ = void 0;
          }
        } finally {
          _ ? Nl() : P = !1;
        }
      }
    }
    var Nl;
    if (typeof sl == "function")
      Nl = function() {
        sl(Ll);
      };
    else if (typeof MessageChannel < "u") {
      var bt = new MessageChannel(), st = bt.port2;
      bt.port1.onmessage = Ll, Nl = function() {
        st.postMessage(null);
      };
    } else
      Nl = function() {
        Ml(Ll, 0);
      };
    function xl(b, _) {
      G = Ml(function() {
        b(c.unstable_now());
      }, _);
    }
    c.unstable_IdlePriority = 5, c.unstable_ImmediatePriority = 1, c.unstable_LowPriority = 4, c.unstable_NormalPriority = 3, c.unstable_Profiling = null, c.unstable_UserBlockingPriority = 2, c.unstable_cancelCallback = function(b) {
      b.callback = null;
    }, c.unstable_forceFrameRate = function(b) {
      0 > b || 125 < b ? console.error(
        "forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported"
      ) : Ol = 0 < b ? Math.floor(1e3 / b) : 5;
    }, c.unstable_getCurrentPriorityLevel = function() {
      return hl;
    }, c.unstable_next = function(b) {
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
        return b();
      } finally {
        hl = q;
      }
    }, c.unstable_requestPaint = function() {
      ft = !0;
    }, c.unstable_runWithPriority = function(b, _) {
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
      var q = hl;
      hl = b;
      try {
        return _();
      } finally {
        hl = q;
      }
    }, c.unstable_scheduleCallback = function(b, _, q) {
      var cl = c.unstable_now();
      switch (typeof q == "object" && q !== null ? (q = q.delay, q = typeof q == "number" && 0 < q ? cl + q : cl) : q = cl, b) {
        case 1:
          var fl = -1;
          break;
        case 2:
          fl = 250;
          break;
        case 5:
          fl = 1073741823;
          break;
        case 4:
          fl = 1e4;
          break;
        default:
          fl = 5e3;
      }
      return fl = q + fl, b = {
        id: Z++,
        callback: _,
        priorityLevel: b,
        startTime: q,
        expirationTime: fl,
        sortIndex: -1
      }, q > cl ? (b.sortIndex = q, p(T, b), E(U) === null && b === E(T) && (ul ? (jt(G), G = -1) : ul = !0, xl(zl, q - cl))) : (b.sortIndex = fl, p(U, b), _l || Yl || (_l = !0, P || (P = !0, Nl()))), b;
    }, c.unstable_shouldYield = $l, c.unstable_wrapCallback = function(b) {
      var _ = hl;
      return function() {
        var q = hl;
        hl = _;
        try {
          return b.apply(this, arguments);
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
var Uf = { exports: {} }, V = {};
var qd;
function Em() {
  if (qd) return V;
  qd = 1;
  var c = /* @__PURE__ */ Symbol.for("react.transitional.element"), p = /* @__PURE__ */ Symbol.for("react.portal"), E = /* @__PURE__ */ Symbol.for("react.fragment"), s = /* @__PURE__ */ Symbol.for("react.strict_mode"), R = /* @__PURE__ */ Symbol.for("react.profiler"), j = /* @__PURE__ */ Symbol.for("react.consumer"), L = /* @__PURE__ */ Symbol.for("react.context"), ll = /* @__PURE__ */ Symbol.for("react.forward_ref"), U = /* @__PURE__ */ Symbol.for("react.suspense"), T = /* @__PURE__ */ Symbol.for("react.memo"), Z = /* @__PURE__ */ Symbol.for("react.lazy"), H = /* @__PURE__ */ Symbol.for("react.activity"), hl = Symbol.iterator;
  function Yl(d) {
    return d === null || typeof d != "object" ? null : (d = hl && d[hl] || d["@@iterator"], typeof d == "function" ? d : null);
  }
  var _l = {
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
  function Ml(d, z, O) {
    this.props = d, this.context = z, this.refs = ft, this.updater = O || _l;
  }
  Ml.prototype.isReactComponent = {}, Ml.prototype.setState = function(d, z) {
    if (typeof d != "object" && typeof d != "function" && d != null)
      throw Error(
        "takes an object of state variables to update or a function which returns an object of state variables."
      );
    this.updater.enqueueSetState(this, d, z, "setState");
  }, Ml.prototype.forceUpdate = function(d) {
    this.updater.enqueueForceUpdate(this, d, "forceUpdate");
  };
  function jt() {
  }
  jt.prototype = Ml.prototype;
  function sl(d, z, O) {
    this.props = d, this.context = z, this.refs = ft, this.updater = O || _l;
  }
  var Vl = sl.prototype = new jt();
  Vl.constructor = sl, ul(Vl, Ml.prototype), Vl.isPureReactComponent = !0;
  var zl = Array.isArray;
  function P() {
  }
  var G = { H: null, A: null, T: null, S: null }, Ol = Object.prototype.hasOwnProperty;
  function lt(d, z, O) {
    var D = O.ref;
    return {
      $$typeof: c,
      type: d,
      key: z,
      ref: D !== void 0 ? D : null,
      props: O
    };
  }
  function $l(d, z) {
    return lt(d.type, z, d.props);
  }
  function Ll(d) {
    return typeof d == "object" && d !== null && d.$$typeof === c;
  }
  function Nl(d) {
    var z = { "=": "=0", ":": "=2" };
    return "$" + d.replace(/[=:]/g, function(O) {
      return z[O];
    });
  }
  var bt = /\/+/g;
  function st(d, z) {
    return typeof d == "object" && d !== null && d.key != null ? Nl("" + d.key) : z.toString(36);
  }
  function xl(d) {
    switch (d.status) {
      case "fulfilled":
        return d.value;
      case "rejected":
        throw d.reason;
      default:
        switch (typeof d.status == "string" ? d.then(P, P) : (d.status = "pending", d.then(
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
  function b(d, z, O, D, Q) {
    var J = typeof d;
    (J === "undefined" || J === "boolean") && (d = null);
    var tl = !1;
    if (d === null) tl = !0;
    else
      switch (J) {
        case "bigint":
        case "string":
        case "number":
          tl = !0;
          break;
        case "object":
          switch (d.$$typeof) {
            case c:
            case p:
              tl = !0;
              break;
            case Z:
              return tl = d._init, b(
                tl(d._payload),
                z,
                O,
                D,
                Q
              );
          }
      }
    if (tl)
      return Q = Q(d), tl = D === "" ? "." + st(d, 0) : D, zl(Q) ? (O = "", tl != null && (O = tl.replace(bt, "$&/") + "/"), b(Q, z, O, "", function(ca) {
        return ca;
      })) : Q != null && (Ll(Q) && (Q = $l(
        Q,
        O + (Q.key == null || d && d.key === Q.key ? "" : ("" + Q.key).replace(
          bt,
          "$&/"
        ) + "/") + tl
      )), z.push(Q)), 1;
    tl = 0;
    var Al = D === "" ? "." : D + ":";
    if (zl(d))
      for (var ml = 0; ml < d.length; ml++)
        D = d[ml], J = Al + st(D, ml), tl += b(
          D,
          z,
          O,
          J,
          Q
        );
    else if (ml = Yl(d), typeof ml == "function")
      for (d = ml.call(d), ml = 0; !(D = d.next()).done; )
        D = D.value, J = Al + st(D, ml++), tl += b(
          D,
          z,
          O,
          J,
          Q
        );
    else if (J === "object") {
      if (typeof d.then == "function")
        return b(
          xl(d),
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
    return b(d, D, "", "", function(J) {
      return z.call(O, J, Q++);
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
  var cl = typeof reportError == "function" ? reportError : function(d) {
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
  }, fl = {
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
      if (!Ll(d))
        throw Error(
          "React.Children.only expected to receive a single React element child."
        );
      return d;
    }
  };
  return V.Activity = H, V.Children = fl, V.Component = Ml, V.Fragment = E, V.Profiler = R, V.PureComponent = sl, V.StrictMode = s, V.Suspense = U, V.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE = G, V.__COMPILER_RUNTIME = {
    __proto__: null,
    c: function(d) {
      return G.H.useMemoCache(d);
    }
  }, V.cache = function(d) {
    return function() {
      return d.apply(null, arguments);
    };
  }, V.cacheSignal = function() {
    return null;
  }, V.cloneElement = function(d, z, O) {
    if (d == null)
      throw Error(
        "The argument must be a React element, but you passed " + d + "."
      );
    var D = ul({}, d.props), Q = d.key;
    if (z != null)
      for (J in z.key !== void 0 && (Q = "" + z.key), z)
        !Ol.call(z, J) || J === "key" || J === "__self" || J === "__source" || J === "ref" && z.ref === void 0 || (D[J] = z[J]);
    var J = arguments.length - 2;
    if (J === 1) D.children = O;
    else if (1 < J) {
      for (var tl = Array(J), Al = 0; Al < J; Al++)
        tl[Al] = arguments[Al + 2];
      D.children = tl;
    }
    return lt(d.type, Q, D);
  }, V.createContext = function(d) {
    return d = {
      $$typeof: L,
      _currentValue: d,
      _currentValue2: d,
      _threadCount: 0,
      Provider: null,
      Consumer: null
    }, d.Provider = d, d.Consumer = {
      $$typeof: j,
      _context: d
    }, d;
  }, V.createElement = function(d, z, O) {
    var D, Q = {}, J = null;
    if (z != null)
      for (D in z.key !== void 0 && (J = "" + z.key), z)
        Ol.call(z, D) && D !== "key" && D !== "__self" && D !== "__source" && (Q[D] = z[D]);
    var tl = arguments.length - 2;
    if (tl === 1) Q.children = O;
    else if (1 < tl) {
      for (var Al = Array(tl), ml = 0; ml < tl; ml++)
        Al[ml] = arguments[ml + 2];
      Q.children = Al;
    }
    if (d && d.defaultProps)
      for (D in tl = d.defaultProps, tl)
        Q[D] === void 0 && (Q[D] = tl[D]);
    return lt(d, J, Q);
  }, V.createRef = function() {
    return { current: null };
  }, V.forwardRef = function(d) {
    return { $$typeof: ll, render: d };
  }, V.isValidElement = Ll, V.lazy = function(d) {
    return {
      $$typeof: Z,
      _payload: { _status: -1, _result: d },
      _init: q
    };
  }, V.memo = function(d, z) {
    return {
      $$typeof: T,
      type: d,
      compare: z === void 0 ? null : z
    };
  }, V.startTransition = function(d) {
    var z = G.T, O = {};
    G.T = O;
    try {
      var D = d(), Q = G.S;
      Q !== null && Q(O, D), typeof D == "object" && D !== null && typeof D.then == "function" && D.then(P, cl);
    } catch (J) {
      cl(J);
    } finally {
      z !== null && O.types !== null && (z.types = O.types), G.T = z;
    }
  }, V.unstable_useCacheRefresh = function() {
    return G.H.useCacheRefresh();
  }, V.use = function(d) {
    return G.H.use(d);
  }, V.useActionState = function(d, z, O) {
    return G.H.useActionState(d, z, O);
  }, V.useCallback = function(d, z) {
    return G.H.useCallback(d, z);
  }, V.useContext = function(d) {
    return G.H.useContext(d);
  }, V.useDebugValue = function() {
  }, V.useDeferredValue = function(d, z) {
    return G.H.useDeferredValue(d, z);
  }, V.useEffect = function(d, z) {
    return G.H.useEffect(d, z);
  }, V.useEffectEvent = function(d) {
    return G.H.useEffectEvent(d);
  }, V.useId = function() {
    return G.H.useId();
  }, V.useImperativeHandle = function(d, z, O) {
    return G.H.useImperativeHandle(d, z, O);
  }, V.useInsertionEffect = function(d, z) {
    return G.H.useInsertionEffect(d, z);
  }, V.useLayoutEffect = function(d, z) {
    return G.H.useLayoutEffect(d, z);
  }, V.useMemo = function(d, z) {
    return G.H.useMemo(d, z);
  }, V.useOptimistic = function(d, z) {
    return G.H.useOptimistic(d, z);
  }, V.useReducer = function(d, z, O) {
    return G.H.useReducer(d, z, O);
  }, V.useRef = function(d) {
    return G.H.useRef(d);
  }, V.useState = function(d) {
    return G.H.useState(d);
  }, V.useSyncExternalStore = function(d, z, O) {
    return G.H.useSyncExternalStore(
      d,
      z,
      O
    );
  }, V.useTransition = function() {
    return G.H.useTransition();
  }, V.version = "19.2.3", V;
}
var Bd;
function Rf() {
  return Bd || (Bd = 1, Uf.exports = Em()), Uf.exports;
}
var Df = { exports: {} }, Fl = {};
var Yd;
function xm() {
  if (Yd) return Fl;
  Yd = 1;
  var c = Rf();
  function p(U) {
    var T = "https://react.dev/errors/" + U;
    if (1 < arguments.length) {
      T += "?args[]=" + encodeURIComponent(arguments[1]);
      for (var Z = 2; Z < arguments.length; Z++)
        T += "&args[]=" + encodeURIComponent(arguments[Z]);
    }
    return "Minified React error #" + U + "; visit " + T + " for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";
  }
  function E() {
  }
  var s = {
    d: {
      f: E,
      r: function() {
        throw Error(p(522));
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
  function j(U, T, Z) {
    var H = 3 < arguments.length && arguments[3] !== void 0 ? arguments[3] : null;
    return {
      $$typeof: R,
      key: H == null ? null : "" + H,
      children: U,
      containerInfo: T,
      implementation: Z
    };
  }
  var L = c.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  function ll(U, T) {
    if (U === "font") return "";
    if (typeof T == "string")
      return T === "use-credentials" ? T : "";
  }
  return Fl.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE = s, Fl.createPortal = function(U, T) {
    var Z = 2 < arguments.length && arguments[2] !== void 0 ? arguments[2] : null;
    if (!T || T.nodeType !== 1 && T.nodeType !== 9 && T.nodeType !== 11)
      throw Error(p(299));
    return j(U, T, null, Z);
  }, Fl.flushSync = function(U) {
    var T = L.T, Z = s.p;
    try {
      if (L.T = null, s.p = 2, U) return U();
    } finally {
      L.T = T, s.p = Z, s.d.f();
    }
  }, Fl.preconnect = function(U, T) {
    typeof U == "string" && (T ? (T = T.crossOrigin, T = typeof T == "string" ? T === "use-credentials" ? T : "" : void 0) : T = null, s.d.C(U, T));
  }, Fl.prefetchDNS = function(U) {
    typeof U == "string" && s.d.D(U);
  }, Fl.preinit = function(U, T) {
    if (typeof U == "string" && T && typeof T.as == "string") {
      var Z = T.as, H = ll(Z, T.crossOrigin), hl = typeof T.integrity == "string" ? T.integrity : void 0, Yl = typeof T.fetchPriority == "string" ? T.fetchPriority : void 0;
      Z === "style" ? s.d.S(
        U,
        typeof T.precedence == "string" ? T.precedence : void 0,
        {
          crossOrigin: H,
          integrity: hl,
          fetchPriority: Yl
        }
      ) : Z === "script" && s.d.X(U, {
        crossOrigin: H,
        integrity: hl,
        fetchPriority: Yl,
        nonce: typeof T.nonce == "string" ? T.nonce : void 0
      });
    }
  }, Fl.preinitModule = function(U, T) {
    if (typeof U == "string")
      if (typeof T == "object" && T !== null) {
        if (T.as == null || T.as === "script") {
          var Z = ll(
            T.as,
            T.crossOrigin
          );
          s.d.M(U, {
            crossOrigin: Z,
            integrity: typeof T.integrity == "string" ? T.integrity : void 0,
            nonce: typeof T.nonce == "string" ? T.nonce : void 0
          });
        }
      } else T == null && s.d.M(U);
  }, Fl.preload = function(U, T) {
    if (typeof U == "string" && typeof T == "object" && T !== null && typeof T.as == "string") {
      var Z = T.as, H = ll(Z, T.crossOrigin);
      s.d.L(U, Z, {
        crossOrigin: H,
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
        var Z = ll(T.as, T.crossOrigin);
        s.d.m(U, {
          as: typeof T.as == "string" && T.as !== "script" ? T.as : void 0,
          crossOrigin: Z,
          integrity: typeof T.integrity == "string" ? T.integrity : void 0
        });
      } else s.d.m(U);
  }, Fl.requestFormReset = function(U) {
    s.d.r(U);
  }, Fl.unstable_batchedUpdates = function(U, T) {
    return U(T);
  }, Fl.useFormState = function(U, T, Z) {
    return L.H.useFormState(U, T, Z);
  }, Fl.useFormStatus = function() {
    return L.H.useHostTransitionStatus();
  }, Fl.version = "19.2.3", Fl;
}
var Ld;
function Am() {
  if (Ld) return Df.exports;
  Ld = 1;
  function c() {
    if (!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ > "u" || typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE != "function"))
      try {
        __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(c);
      } catch (p) {
        console.error(p);
      }
  }
  return c(), Df.exports = xm(), Df.exports;
}
var Gd;
function Tm() {
  if (Gd) return Yn;
  Gd = 1;
  var c = Sm(), p = Rf(), E = Am();
  function s(l) {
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
  function j(l) {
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
  function ll(l) {
    if (l.tag === 31) {
      var t = l.memoizedState;
      if (t === null && (l = l.alternate, l !== null && (t = l.memoizedState)), t !== null) return t.dehydrated;
    }
    return null;
  }
  function U(l) {
    if (j(l) !== l)
      throw Error(s(188));
  }
  function T(l) {
    var t = l.alternate;
    if (!t) {
      if (t = j(l), t === null) throw Error(s(188));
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
        throw Error(s(188));
      }
      if (a.return !== e.return) a = n, e = u;
      else {
        for (var i = !1, f = n.child; f; ) {
          if (f === a) {
            i = !0, a = n, e = u;
            break;
          }
          if (f === e) {
            i = !0, e = n, a = u;
            break;
          }
          f = f.sibling;
        }
        if (!i) {
          for (f = u.child; f; ) {
            if (f === a) {
              i = !0, a = u, e = n;
              break;
            }
            if (f === e) {
              i = !0, e = u, a = n;
              break;
            }
            f = f.sibling;
          }
          if (!i) throw Error(s(189));
        }
      }
      if (a.alternate !== e) throw Error(s(190));
    }
    if (a.tag !== 3) throw Error(s(188));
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
  var H = Object.assign, hl = /* @__PURE__ */ Symbol.for("react.element"), Yl = /* @__PURE__ */ Symbol.for("react.transitional.element"), _l = /* @__PURE__ */ Symbol.for("react.portal"), ul = /* @__PURE__ */ Symbol.for("react.fragment"), ft = /* @__PURE__ */ Symbol.for("react.strict_mode"), Ml = /* @__PURE__ */ Symbol.for("react.profiler"), jt = /* @__PURE__ */ Symbol.for("react.consumer"), sl = /* @__PURE__ */ Symbol.for("react.context"), Vl = /* @__PURE__ */ Symbol.for("react.forward_ref"), zl = /* @__PURE__ */ Symbol.for("react.suspense"), P = /* @__PURE__ */ Symbol.for("react.suspense_list"), G = /* @__PURE__ */ Symbol.for("react.memo"), Ol = /* @__PURE__ */ Symbol.for("react.lazy"), lt = /* @__PURE__ */ Symbol.for("react.activity"), $l = /* @__PURE__ */ Symbol.for("react.memo_cache_sentinel"), Ll = Symbol.iterator;
  function Nl(l) {
    return l === null || typeof l != "object" ? null : (l = Ll && l[Ll] || l["@@iterator"], typeof l == "function" ? l : null);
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
      case Ml:
        return "Profiler";
      case ft:
        return "StrictMode";
      case zl:
        return "Suspense";
      case P:
        return "SuspenseList";
      case lt:
        return "Activity";
    }
    if (typeof l == "object")
      switch (l.$$typeof) {
        case _l:
          return "Portal";
        case sl:
          return l.displayName || "Context";
        case jt:
          return (l._context.displayName || "Context") + ".Consumer";
        case Vl:
          var t = l.render;
          return l = l.displayName, l || (l = t.displayName || t.name || "", l = l !== "" ? "ForwardRef(" + l + ")" : "ForwardRef"), l;
        case G:
          return t = l.displayName || null, t !== null ? t : st(l.type) || "Memo";
        case Ol:
          t = l._payload, l = l._init;
          try {
            return st(l(t));
          } catch {
          }
      }
    return null;
  }
  var xl = Array.isArray, b = p.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE, _ = E.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE, q = {
    pending: !1,
    data: null,
    method: null,
    action: null
  }, cl = [], fl = -1;
  function d(l) {
    return { current: l };
  }
  function z(l) {
    0 > fl || (l.current = cl[fl], cl[fl] = null, fl--);
  }
  function O(l, t) {
    fl++, cl[fl] = l.current, l.current = t;
  }
  var D = d(null), Q = d(null), J = d(null), tl = d(null);
  function Al(l, t) {
    switch (O(J, t), O(Q, l), O(D, null), t.nodeType) {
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
    z(D), z(Q), z(J);
  }
  function ca(l) {
    l.memoizedState !== null && O(tl, l);
    var t = D.current, a = ad(t, l.type);
    t !== a && (O(Q, l), O(D, a));
  }
  function Ia(l) {
    Q.current === l && (z(D), z(Q)), tl.current === l && (z(tl), Cn._currentValue = q);
  }
  var Pa, Qn;
  function Gt(l) {
    if (Pa === void 0)
      try {
        throw Error();
      } catch (a) {
        var t = a.stack.trim().match(/\n( *(at )?)/);
        Pa = t && t[1] || "", Qn = -1 < a.stack.indexOf(`
    at`) ? " (<anonymous>)" : -1 < a.stack.indexOf("@") ? "@unknown:0:0" : "";
      }
    return `
` + Pa + l + Qn;
  }
  var le = !1;
  function te(l, t) {
    if (!l || le) return "";
    le = !0;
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
                } catch (S) {
                  var g = S;
                }
                Reflect.construct(l, [], N);
              } else {
                try {
                  N.call();
                } catch (S) {
                  g = S;
                }
                l.call(N.prototype);
              }
            } else {
              try {
                throw Error();
              } catch (S) {
                g = S;
              }
              (N = l()) && typeof N.catch == "function" && N.catch(function() {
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
      var u = e.DetermineComponentFrameRoot(), i = u[0], f = u[1];
      if (i && f) {
        var o = i.split(`
`), y = f.split(`
`);
        for (n = e = 0; e < o.length && !o[e].includes("DetermineComponentFrameRoot"); )
          e++;
        for (; n < y.length && !y[n].includes(
          "DetermineComponentFrameRoot"
        ); )
          n++;
        if (e === o.length || n === y.length)
          for (e = o.length - 1, n = y.length - 1; 1 <= e && 0 <= n && o[e] !== y[n]; )
            n--;
        for (; 1 <= e && 0 <= n; e--, n--)
          if (o[e] !== y[n]) {
            if (e !== 1 || n !== 1)
              do
                if (e--, n--, 0 > n || o[e] !== y[n]) {
                  var x = `
` + o[e].replace(" at new ", " at ");
                  return l.displayName && x.includes("<anonymous>") && (x = x.replace("<anonymous>", l.displayName)), x;
                }
              while (1 <= e && 0 <= n);
            break;
          }
      }
    } finally {
      le = !1, Error.prepareStackTrace = a;
    }
    return (a = l ? l.displayName || l.name : "") ? Gt(a) : "";
  }
  function oi(l, t) {
    switch (l.tag) {
      case 26:
      case 27:
      case 5:
        return Gt(l.type);
      case 16:
        return Gt("Lazy");
      case 13:
        return l.child !== t && t !== null ? Gt("Suspense Fallback") : Gt("Suspense");
      case 19:
        return Gt("SuspenseList");
      case 0:
      case 15:
        return te(l.type, !1);
      case 11:
        return te(l.type.render, !1);
      case 1:
        return te(l.type, !0);
      case 31:
        return Gt("Activity");
      default:
        return "";
    }
  }
  function Vn(l) {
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
  var Ge = Object.prototype.hasOwnProperty, Xt = c.unstable_scheduleCallback, Xe = c.unstable_cancelCallback, Qe = c.unstable_shouldYield, X = c.unstable_requestPaint, Zl = c.unstable_now, ri = c.unstable_getCurrentPriorityLevel, Ve = c.unstable_ImmediatePriority, Zn = c.unstable_UserBlockingPriority, Kn = c.unstable_NormalPriority, Id = c.unstable_LowPriority, jf = c.unstable_IdlePriority, Pd = c.log, l0 = c.unstable_setDisableYieldValue, Ze = null, ot = null;
  function fa(l) {
    if (typeof Pd == "function" && l0(l), ot && typeof ot.setStrictMode == "function")
      try {
        ot.setStrictMode(Ze, l);
      } catch {
      }
  }
  var rt = Math.clz32 ? Math.clz32 : e0, t0 = Math.log, a0 = Math.LN2;
  function e0(l) {
    return l >>>= 0, l === 0 ? 32 : 31 - (t0(l) / a0 | 0) | 0;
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
    var f = e & 134217727;
    return f !== 0 ? (e = f & ~u, e !== 0 ? n = Ca(e) : (i &= f, i !== 0 ? n = Ca(i) : a || (a = f & ~l, a !== 0 && (n = Ca(a))))) : (f = e & ~u, f !== 0 ? n = Ca(f) : i !== 0 ? n = Ca(i) : a || (a = e & ~l, a !== 0 && (n = Ca(a)))), n === 0 ? 0 : t !== 0 && t !== n && (t & u) === 0 && (u = n & -n, a = t & -t, u >= a || u === 32 && (a & 4194048) !== 0) ? t : n;
  }
  function Ke(l, t) {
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
  function u0(l, t, a, e, n, u) {
    var i = l.pendingLanes;
    l.pendingLanes = a, l.suspendedLanes = 0, l.pingedLanes = 0, l.warmLanes = 0, l.expiredLanes &= a, l.entangledLanes &= a, l.errorRecoveryDisabledLanes &= a, l.shellSuspendCounter = 0;
    var f = l.entanglements, o = l.expirationTimes, y = l.hiddenUpdates;
    for (a = i & ~a; 0 < a; ) {
      var x = 31 - rt(a), N = 1 << x;
      f[x] = 0, o[x] = -1;
      var g = y[x];
      if (g !== null)
        for (y[x] = null, x = 0; x < g.length; x++) {
          var S = g[x];
          S !== null && (S.lane &= -536870913);
        }
      a &= ~N;
    }
    e !== 0 && qf(l, e, 0), u !== 0 && n === 0 && l.tag !== 0 && (l.suspendedLanes |= u & ~(i & ~t));
  }
  function qf(l, t, a) {
    l.pendingLanes |= t, l.suspendedLanes &= ~t;
    var e = 31 - rt(t);
    l.entangledLanes |= t, l.entanglements[e] = l.entanglements[e] | 1073741824 | a & 261930;
  }
  function Bf(l, t) {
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
  var sa = Math.random().toString(36).slice(2), Kl = "__reactFiber$" + sa, tt = "__reactProps$" + sa, ae = "__reactContainer$" + sa, vi = "__reactEvents$" + sa, i0 = "__reactListeners$" + sa, c0 = "__reactHandles$" + sa, Xf = "__reactResources$" + sa, Je = "__reactMarker$" + sa;
  function yi(l) {
    delete l[Kl], delete l[tt], delete l[vi], delete l[i0], delete l[c0];
  }
  function ee(l) {
    var t = l[Kl];
    if (t) return t;
    for (var a = l.parentNode; a; ) {
      if (t = a[ae] || a[Kl]) {
        if (a = t.alternate, t.child !== null || a !== null && a.child !== null)
          for (l = sd(l); l !== null; ) {
            if (a = l[Kl]) return a;
            l = sd(l);
          }
        return t;
      }
      l = a, a = l.parentNode;
    }
    return null;
  }
  function ne(l) {
    if (l = l[Kl] || l[ae]) {
      var t = l.tag;
      if (t === 5 || t === 6 || t === 13 || t === 31 || t === 26 || t === 27 || t === 3)
        return l;
    }
    return null;
  }
  function ke(l) {
    var t = l.tag;
    if (t === 5 || t === 26 || t === 27 || t === 6) return l.stateNode;
    throw Error(s(33));
  }
  function ue(l) {
    var t = l[Xf];
    return t || (t = l[Xf] = { hoistableStyles: /* @__PURE__ */ new Map(), hoistableScripts: /* @__PURE__ */ new Map() }), t;
  }
  function Xl(l) {
    l[Je] = !0;
  }
  var Qf = /* @__PURE__ */ new Set(), Vf = {};
  function ja(l, t) {
    ie(l, t), ie(l + "Capture", t);
  }
  function ie(l, t) {
    for (Vf[l] = t, l = 0; l < t.length; l++)
      Qf.add(t[l]);
  }
  var f0 = RegExp(
    "^[:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD][:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]*$"
  ), Zf = {}, Kf = {};
  function s0(l) {
    return Ge.call(Kf, l) ? !0 : Ge.call(Zf, l) ? !1 : f0.test(l) ? Kf[l] = !0 : (Zf[l] = !0, !1);
  }
  function $n(l, t, a) {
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
  function In(l) {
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
  function gi(l, t, a, e, n, u, i, f) {
    l.name = "", i != null && typeof i != "function" && typeof i != "symbol" && typeof i != "boolean" ? l.type = i : l.removeAttribute("type"), t != null ? i === "number" ? (t === 0 && l.value === "" || l.value != t) && (l.value = "" + St(t)) : l.value !== "" + St(t) && (l.value = "" + St(t)) : i !== "submit" && i !== "reset" || l.removeAttribute("value"), t != null ? bi(l, i, St(t)) : a != null ? bi(l, i, St(a)) : e != null && l.removeAttribute("value"), n == null && u != null && (l.defaultChecked = !!u), n != null && (l.checked = n && typeof n != "function" && typeof n != "symbol"), f != null && typeof f != "function" && typeof f != "symbol" && typeof f != "boolean" ? l.name = "" + St(f) : l.removeAttribute("name");
  }
  function kf(l, t, a, e, n, u, i, f) {
    if (u != null && typeof u != "function" && typeof u != "symbol" && typeof u != "boolean" && (l.type = u), t != null || a != null) {
      if (!(u !== "submit" && u !== "reset" || t != null)) {
        pi(l);
        return;
      }
      a = a != null ? "" + St(a) : "", t = t != null ? "" + St(t) : a, f || t === l.value || (l.value = t), l.defaultValue = t;
    }
    e = e ?? n, e = typeof e != "function" && typeof e != "symbol" && !!e, l.checked = f ? l.checked : !!e, l.defaultChecked = !!e, i != null && typeof i != "function" && typeof i != "symbol" && typeof i != "boolean" && (l.name = i), pi(l);
  }
  function bi(l, t, a) {
    t === "number" && In(l.ownerDocument) === l || l.defaultValue === "" + a || (l.defaultValue = "" + a);
  }
  function ce(l, t, a, e) {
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
        if (a != null) throw Error(s(92));
        if (xl(e)) {
          if (1 < e.length) throw Error(s(93));
          e = e[0];
        }
        a = e;
      }
      a == null && (a = ""), t = a;
    }
    a = St(t), l.defaultValue = a, e = l.textContent, e === a && e !== "" && e !== null && (l.value = e), pi(l);
  }
  function fe(l, t) {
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
      throw Error(s(62));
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
  function Pn(l) {
    return m0.test("" + l) ? "javascript:throw new Error('React has blocked a javascript: URL as a security precaution.')" : l;
  }
  function Vt() {
  }
  var Ei = null;
  function xi(l) {
    return l = l.target || l.srcElement || window, l.correspondingUseElement && (l = l.correspondingUseElement), l.nodeType === 3 ? l.parentNode : l;
  }
  var se = null, oe = null;
  function Pf(l) {
    var t = ne(l);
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
                if (!n) throw Error(s(90));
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
          t = a.value, t != null && ce(l, !!a.multiple, t, !1);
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
      if (Ai = !1, (se !== null || oe !== null) && (Gu(), se && (t = se, l = oe, oe = se = null, Pf(t), l)))
        for (t = 0; t < l.length; t++) Pf(l[t]);
    }
  }
  function We(l, t) {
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
        s(231, t, typeof a)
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
  var oa = null, zi = null, lu = null;
  function ts() {
    if (lu) return lu;
    var l, t = zi, a = t.length, e, n = "value" in oa ? oa.value : oa.textContent, u = n.length;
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
  function as() {
    return !1;
  }
  function at(l) {
    function t(a, e, n, u, i) {
      this._reactName = a, this._targetInst = n, this.type = e, this.nativeEvent = u, this.target = i, this.currentTarget = null;
      for (var f in l)
        l.hasOwnProperty(f) && (a = l[f], this[f] = a ? a(u) : u[f]);
      return this.isDefaultPrevented = (u.defaultPrevented != null ? u.defaultPrevented : u.returnValue === !1) ? au : as, this.isPropagationStopped = as, this;
    }
    return H(t.prototype, {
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
  }, eu = at(Ha), Fe = H({}, Ha, { view: 0, detail: 0 }), v0 = at(Fe), Ni, _i, Ie, nu = H({}, Fe, {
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
  }), es = at(nu), y0 = H({}, nu, { dataTransfer: 0 }), p0 = at(y0), g0 = H({}, Fe, { relatedTarget: 0 }), Oi = at(g0), b0 = H({}, Ha, {
    animationName: 0,
    elapsedTime: 0,
    pseudoElement: 0
  }), S0 = at(b0), E0 = H({}, Ha, {
    clipboardData: function(l) {
      return "clipboardData" in l ? l.clipboardData : window.clipboardData;
    }
  }), x0 = at(E0), A0 = H({}, Ha, { data: 0 }), ns = at(A0), T0 = {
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
  var O0 = H({}, Fe, {
    key: function(l) {
      if (l.key) {
        var t = T0[l.key] || l.key;
        if (t !== "Unidentified") return t;
      }
      return l.type === "keypress" ? (l = tu(l), l === 13 ? "Enter" : String.fromCharCode(l)) : l.type === "keydown" || l.type === "keyup" ? z0[l.keyCode] || "Unidentified" : "";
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
  }), U0 = at(O0), D0 = H({}, nu, {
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
  }), us = at(D0), M0 = H({}, Fe, {
    touches: 0,
    targetTouches: 0,
    changedTouches: 0,
    altKey: 0,
    metaKey: 0,
    ctrlKey: 0,
    shiftKey: 0,
    getModifierState: Ui
  }), R0 = at(M0), C0 = H({}, Ha, {
    propertyName: 0,
    elapsedTime: 0,
    pseudoElement: 0
  }), j0 = at(C0), H0 = H({}, nu, {
    deltaX: function(l) {
      return "deltaX" in l ? l.deltaX : "wheelDeltaX" in l ? -l.wheelDeltaX : 0;
    },
    deltaY: function(l) {
      return "deltaY" in l ? l.deltaY : "wheelDeltaY" in l ? -l.wheelDeltaY : "wheelDelta" in l ? -l.wheelDelta : 0;
    },
    deltaZ: 0,
    deltaMode: 0
  }), q0 = at(H0), B0 = H({}, Ha, {
    newState: 0,
    oldState: 0
  }), Y0 = at(B0), L0 = [9, 13, 27, 32], Di = Zt && "CompositionEvent" in window, Pe = null;
  Zt && "documentMode" in document && (Pe = document.documentMode);
  var G0 = Zt && "TextEvent" in window && !Pe, is = Zt && (!Di || Pe && 8 < Pe && 11 >= Pe), cs = " ", fs = !1;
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
  var re = !1;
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
    if (re)
      return l === "compositionend" || !Di && ss(l, t) ? (l = ts(), lu = zi = oa = null, re = !1, l) : null;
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
  var V0 = {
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
    return t === "input" ? !!V0[l.type] : t === "textarea";
  }
  function ds(l, t, a, e) {
    se ? oe ? oe.push(e) : oe = [e] : se = e, t = Ju(t, "onChange"), 0 < t.length && (a = new eu(
      "onChange",
      "change",
      null,
      a,
      e
    ), l.push({ event: a, listeners: t }));
  }
  var ln = null, tn = null;
  function Z0(l) {
    Wr(l, 0);
  }
  function uu(l) {
    var t = ke(l);
    if (Jf(t)) return l;
  }
  function hs(l, t) {
    if (l === "change") return t;
  }
  var ms = !1;
  if (Zt) {
    var Mi;
    if (Zt) {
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
    ln && (ln.detachEvent("onpropertychange", ps), tn = ln = null);
  }
  function ps(l) {
    if (l.propertyName === "value" && uu(tn)) {
      var t = [];
      ds(
        t,
        tn,
        l,
        xi(l)
      ), ls(Z0, t);
    }
  }
  function K0(l, t, a) {
    l === "focusin" ? (ys(), ln = t, tn = a, ln.attachEvent("onpropertychange", ps)) : l === "focusout" && ys();
  }
  function w0(l) {
    if (l === "selectionchange" || l === "keyup" || l === "keydown")
      return uu(tn);
  }
  function J0(l, t) {
    if (l === "click") return uu(t);
  }
  function k0(l, t) {
    if (l === "input" || l === "change")
      return uu(t);
  }
  function W0(l, t) {
    return l === t && (l !== 0 || 1 / l === 1 / t) || l !== l && t !== t;
  }
  var dt = typeof Object.is == "function" ? Object.is : W0;
  function an(l, t) {
    if (dt(l, t)) return !0;
    if (typeof l != "object" || l === null || typeof t != "object" || t === null)
      return !1;
    var a = Object.keys(l), e = Object.keys(t);
    if (a.length !== e.length) return !1;
    for (e = 0; e < a.length; e++) {
      var n = a[e];
      if (!Ge.call(t, n) || !dt(l[n], t[n]))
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
  var $0 = Zt && "documentMode" in document && 11 >= document.documentMode, de = null, ji = null, en = null, Hi = !1;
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
  function qa(l, t) {
    var a = {};
    return a[l.toLowerCase()] = t.toLowerCase(), a["Webkit" + l] = "webkit" + t, a["Moz" + l] = "moz" + t, a;
  }
  var he = {
    animationend: qa("Animation", "AnimationEnd"),
    animationiteration: qa("Animation", "AnimationIteration"),
    animationstart: qa("Animation", "AnimationStart"),
    transitionrun: qa("Transition", "TransitionRun"),
    transitionstart: qa("Transition", "TransitionStart"),
    transitioncancel: qa("Transition", "TransitionCancel"),
    transitionend: qa("Transition", "TransitionEnd")
  }, qi = {}, As = {};
  Zt && (As = document.createElement("div").style, "AnimationEvent" in window || (delete he.animationend.animation, delete he.animationiteration.animation, delete he.animationstart.animation), "TransitionEvent" in window || delete he.transitionend.transition);
  function Ba(l) {
    if (qi[l]) return qi[l];
    if (!he[l]) return l;
    var t = he[l], a;
    for (a in t)
      if (t.hasOwnProperty(a) && a in As)
        return qi[l] = t[a];
    return l;
  }
  var Ts = Ba("animationend"), zs = Ba("animationiteration"), Ns = Ba("animationstart"), F0 = Ba("transitionrun"), I0 = Ba("transitionstart"), P0 = Ba("transitioncancel"), _s = Ba("transitionend"), Os = /* @__PURE__ */ new Map(), Bi = "abort auxClick beforeToggle cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(
    " "
  );
  Bi.push("scrollEnd");
  function Mt(l, t) {
    Os.set(l, t), ja(t, [l]);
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
      u !== 0 && Us(a, n, u);
    }
  }
  function fu(l, t, a, e) {
    xt[me++] = l, xt[me++] = t, xt[me++] = a, xt[me++] = e, Yi |= e, l.lanes |= e, l = l.alternate, l !== null && (l.lanes |= e);
  }
  function Li(l, t, a, e) {
    return fu(l, t, a, e), su(l);
  }
  function Ya(l, t) {
    return fu(l, null, null, t), su(l);
  }
  function Us(l, t, a) {
    l.lanes |= a;
    var e = l.alternate;
    e !== null && (e.lanes |= a);
    for (var n = !1, u = l.return; u !== null; )
      u.childLanes |= a, e = u.alternate, e !== null && (e.childLanes |= a), u.tag === 22 && (l = u.stateNode, l === null || l._visibility & 1 || (n = !0)), l = u, u = u.return;
    return l.tag === 3 ? (u = l.stateNode, n && t !== null && (n = 31 - rt(a), l = u.hiddenUpdates, e = l[n], e === null ? l[n] = [t] : e.push(t), t.lane = a | 536870912), u) : null;
  }
  function su(l) {
    if (50 < Nn)
      throw Nn = 0, kc = null, Error(s(185));
    for (var t = l.return; t !== null; )
      l = t, t = l.return;
    return l.tag === 3 ? l.stateNode : null;
  }
  var ve = {};
  function lh(l, t, a, e) {
    this.tag = l, this.key = a, this.sibling = this.child = this.return = this.stateNode = this.type = this.elementType = null, this.index = 0, this.refCleanup = this.ref = null, this.pendingProps = t, this.dependencies = this.memoizedState = this.updateQueue = this.memoizedProps = null, this.mode = e, this.subtreeFlags = this.flags = 0, this.deletions = null, this.childLanes = this.lanes = 0, this.alternate = null;
  }
  function ht(l, t, a, e) {
    return new lh(l, t, a, e);
  }
  function Gi(l) {
    return l = l.prototype, !(!l || !l.isReactComponent);
  }
  function Kt(l, t) {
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
          return La(a.children, n, u, t);
        case ft:
          i = 8, n |= 24;
          break;
        case Ml:
          return l = ht(12, a, t, n | 2), l.elementType = Ml, l.lanes = u, l;
        case zl:
          return l = ht(13, a, t, n), l.elementType = zl, l.lanes = u, l;
        case P:
          return l = ht(19, a, t, n), l.elementType = P, l.lanes = u, l;
        default:
          if (typeof l == "object" && l !== null)
            switch (l.$$typeof) {
              case sl:
                i = 10;
                break l;
              case jt:
                i = 9;
                break l;
              case Vl:
                i = 11;
                break l;
              case G:
                i = 14;
                break l;
              case Ol:
                i = 16, e = null;
                break l;
            }
          i = 29, a = Error(
            s(130, l === null ? "null" : typeof l, "")
          ), e = null;
      }
    return t = ht(i, a, t, n), t.elementType = l, t.type = e, t.lanes = u, t;
  }
  function La(l, t, a, e) {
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
        stack: Vn(t)
      }, Rs.set(l, t), t);
    }
    return {
      value: l,
      source: t,
      stack: Vn(t)
    };
  }
  var ye = [], pe = 0, ru = null, nn = 0, Tt = [], zt = 0, ra = null, Ht = 1, qt = "";
  function wt(l, t) {
    ye[pe++] = nn, ye[pe++] = ru, ru = l, nn = t;
  }
  function Cs(l, t, a) {
    Tt[zt++] = Ht, Tt[zt++] = qt, Tt[zt++] = ra, ra = l;
    var e = Ht;
    l = qt;
    var n = 32 - rt(e) - 1;
    e &= ~(1 << n), a += 1;
    var u = 32 - rt(t) + n;
    if (30 < u) {
      var i = n - n % 5;
      u = (e & (1 << i) - 1).toString(32), e >>= i, n -= i, Ht = 1 << 32 - rt(t) + n | a << n | e, qt = u + l;
    } else
      Ht = 1 << u | a << n | e, qt = l;
  }
  function Vi(l) {
    l.return !== null && (wt(l, 1), Cs(l, 1, 0));
  }
  function Zi(l) {
    for (; l === ru; )
      ru = ye[--pe], ye[pe] = null, nn = ye[--pe], ye[pe] = null;
    for (; l === ra; )
      ra = Tt[--zt], Tt[zt] = null, qt = Tt[--zt], Tt[zt] = null, Ht = Tt[--zt], Tt[zt] = null;
  }
  function js(l, t) {
    Tt[zt++] = Ht, Tt[zt++] = qt, Tt[zt++] = ra, Ht = t.id, qt = t.overflow, ra = l;
  }
  var wl = null, bl = null, I = !1, da = null, Nt = !1, Ki = Error(s(519));
  function ha(l) {
    var t = Error(
      s(
        418,
        1 < arguments.length && arguments[1] !== void 0 && arguments[1] ? "text" : "HTML",
        ""
      )
    );
    throw un(At(t, l)), Ki;
  }
  function Hs(l) {
    var t = l.stateNode, a = l.type, e = l.memoizedProps;
    switch (t[Kl] = l, t[tt] = e, a) {
      case "dialog":
        W("cancel", t), W("close", t);
        break;
      case "iframe":
      case "object":
      case "embed":
        W("load", t);
        break;
      case "video":
      case "audio":
        for (a = 0; a < On.length; a++)
          W(On[a], t);
        break;
      case "source":
        W("error", t);
        break;
      case "img":
      case "image":
      case "link":
        W("error", t), W("load", t);
        break;
      case "details":
        W("toggle", t);
        break;
      case "input":
        W("invalid", t), kf(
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
        W("invalid", t);
        break;
      case "textarea":
        W("invalid", t), $f(t, e.value, e.defaultValue, e.children);
    }
    a = e.children, typeof a != "string" && typeof a != "number" && typeof a != "bigint" || t.textContent === "" + a || e.suppressHydrationWarning === !0 || Pr(t.textContent, a) ? (e.popover != null && (W("beforetoggle", t), W("toggle", t)), e.onScroll != null && W("scroll", t), e.onScrollEnd != null && W("scrollend", t), e.onClick != null && (t.onclick = Vt), t = !0) : t = !1, t || ha(l, !0);
  }
  function qs(l) {
    for (wl = l.return; wl; )
      switch (wl.tag) {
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
          wl = wl.return;
      }
  }
  function ge(l) {
    if (l !== wl) return !1;
    if (!I) return qs(l), I = !0, !1;
    var t = l.tag, a;
    if ((a = t !== 3 && t !== 27) && ((a = t === 5) && (a = l.type, a = !(a !== "form" && a !== "button") || of(l.type, l.memoizedProps)), a = !a), a && bl && ha(l), qs(l), t === 13) {
      if (l = l.memoizedState, l = l !== null ? l.dehydrated : null, !l) throw Error(s(317));
      bl = fd(l);
    } else if (t === 31) {
      if (l = l.memoizedState, l = l !== null ? l.dehydrated : null, !l) throw Error(s(317));
      bl = fd(l);
    } else
      t === 27 ? (t = bl, _a(l.type) ? (l = vf, vf = null, bl = l) : bl = t) : bl = wl ? Ot(l.stateNode.nextSibling) : null;
    return !0;
  }
  function Ga() {
    bl = wl = null, I = !1;
  }
  function wi() {
    var l = da;
    return l !== null && (it === null ? it = l : it.push.apply(
      it,
      l
    ), da = null), l;
  }
  function un(l) {
    da === null ? da = [l] : da.push(l);
  }
  var Ji = d(null), Xa = null, Jt = null;
  function ma(l, t, a) {
    O(Ji, t._currentValue), t._currentValue = a;
  }
  function kt(l) {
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
          var f = u;
          u = n;
          for (var o = 0; o < t.length; o++)
            if (f.context === t[o]) {
              u.lanes |= a, f = u.alternate, f !== null && (f.lanes |= a), ki(
                u.return,
                a,
                l
              ), e || (i = null);
              break l;
            }
          u = f.next;
        }
      } else if (n.tag === 18) {
        if (i = n.return, i === null) throw Error(s(341));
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
  function be(l, t, a, e) {
    l = null;
    for (var n = t, u = !1; n !== null; ) {
      if (!u) {
        if ((n.flags & 524288) !== 0) u = !0;
        else if ((n.flags & 262144) !== 0) break;
      }
      if (n.tag === 10) {
        var i = n.alternate;
        if (i === null) throw Error(s(387));
        if (i = i.memoizedProps, i !== null) {
          var f = n.type;
          dt(n.pendingProps.value, i.value) || (l !== null ? l.push(f) : l = [f]);
        }
      } else if (n === tl.current) {
        if (i = n.alternate, i === null) throw Error(s(387));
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
  function du(l) {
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
  function Qa(l) {
    Xa = l, Jt = null, l = l.dependencies, l !== null && (l.firstContext = null);
  }
  function Jl(l) {
    return Bs(Xa, l);
  }
  function hu(l, t) {
    return Xa === null && Qa(l), Bs(l, t);
  }
  function Bs(l, t) {
    var a = t._currentValue;
    if (t = { context: t, memoizedValue: a, next: null }, Jt === null) {
      if (l === null) throw Error(s(308));
      Jt = t, l.dependencies = { lanes: 0, firstContext: t }, l.flags |= 524288;
    } else Jt = Jt.next = t;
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
  }, ah = c.unstable_scheduleCallback, eh = c.unstable_NormalPriority, jl = {
    $$typeof: sl,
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
  function cn(l) {
    l.refCount--, l.refCount === 0 && ah(eh, function() {
      l.controller.abort();
    });
  }
  var fn = null, Fi = 0, Se = 0, Ee = null;
  function nh(l, t) {
    if (fn === null) {
      var a = fn = [];
      Fi = 0, Se = lf(), Ee = {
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
    if (--Fi === 0 && fn !== null) {
      Ee !== null && (Ee.status = "fulfilled");
      var l = fn;
      fn = null, Se = 0, Ee = null;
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
  var Ls = b.S;
  b.S = function(l, t) {
    Ar = Zl(), typeof t == "object" && t !== null && typeof t.then == "function" && nh(l, t), Ls !== null && Ls(l, t);
  };
  var Va = d(null);
  function Ii() {
    var l = Va.current;
    return l !== null ? l : gl.pooledCache;
  }
  function mu(l, t) {
    t === null ? O(Va, Va.current) : O(Va, t.pool);
  }
  function Gs() {
    var l = Ii();
    return l === null ? null : { parent: jl._currentValue, pool: l };
  }
  var xe = Error(s(460)), Pi = Error(s(474)), vu = Error(s(542)), yu = { then: function() {
  } };
  function Xs(l) {
    return l = l.status, l === "fulfilled" || l === "rejected";
  }
  function Qs(l, t, a) {
    switch (a = l[a], a === void 0 ? l.push(t) : a !== t && (t.then(Vt, Vt), t = a), t.status) {
      case "fulfilled":
        return t.value;
      case "rejected":
        throw l = t.reason, Zs(l), l;
      default:
        if (typeof t.status == "string") t.then(Vt, Vt);
        else {
          if (l = gl, l !== null && 100 < l.shellSuspendCounter)
            throw Error(s(482));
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
            throw l = t.reason, Zs(l), l;
        }
        throw Ka = t, xe;
    }
  }
  function Za(l) {
    try {
      var t = l._init;
      return t(l._payload);
    } catch (a) {
      throw a !== null && typeof a == "object" && typeof a.then == "function" ? (Ka = a, xe) : a;
    }
  }
  var Ka = null;
  function Vs() {
    if (Ka === null) throw Error(s(459));
    var l = Ka;
    return Ka = null, l;
  }
  function Zs(l) {
    if (l === xe || l === vu)
      throw Error(s(483));
  }
  var Ae = null, sn = 0;
  function pu(l) {
    var t = sn;
    return sn += 1, Ae === null && (Ae = []), Qs(Ae, l, t);
  }
  function on(l, t) {
    t = t.props.ref, l.ref = t !== void 0 ? t : null;
  }
  function gu(l, t) {
    throw t.$$typeof === hl ? Error(s(525)) : (l = Object.prototype.toString.call(t), Error(
      s(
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
      return m = Kt(m, r), m.index = 0, m.sibling = null, m;
    }
    function u(m, r, v) {
      return m.index = v, l ? (v = m.alternate, v !== null ? (v = v.index, v < r ? (m.flags |= 67108866, r) : v) : (m.flags |= 67108866, r)) : (m.flags |= 1048576, r);
    }
    function i(m) {
      return l && m.alternate === null && (m.flags |= 67108866), m;
    }
    function f(m, r, v, A) {
      return r === null || r.tag !== 6 ? (r = Xi(v, m.mode, A), r.return = m, r) : (r = n(r, v), r.return = m, r);
    }
    function o(m, r, v, A) {
      var B = v.type;
      return B === ul ? x(
        m,
        r,
        v.props.children,
        A,
        v.key
      ) : r !== null && (r.elementType === B || typeof B == "object" && B !== null && B.$$typeof === Ol && Za(B) === r.type) ? (r = n(r, v.props), on(r, v), r.return = m, r) : (r = ou(
        v.type,
        v.key,
        v.props,
        null,
        m.mode,
        A
      ), on(r, v), r.return = m, r);
    }
    function y(m, r, v, A) {
      return r === null || r.tag !== 4 || r.stateNode.containerInfo !== v.containerInfo || r.stateNode.implementation !== v.implementation ? (r = Qi(v, m.mode, A), r.return = m, r) : (r = n(r, v.children || []), r.return = m, r);
    }
    function x(m, r, v, A, B) {
      return r === null || r.tag !== 7 ? (r = La(
        v,
        m.mode,
        A,
        B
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
          case Yl:
            return v = ou(
              r.type,
              r.key,
              r.props,
              null,
              m.mode,
              v
            ), on(v, r), v.return = m, v;
          case _l:
            return r = Qi(
              r,
              m.mode,
              v
            ), r.return = m, r;
          case Ol:
            return r = Za(r), N(m, r, v);
        }
        if (xl(r) || Nl(r))
          return r = La(
            r,
            m.mode,
            v,
            null
          ), r.return = m, r;
        if (typeof r.then == "function")
          return N(m, pu(r), v);
        if (r.$$typeof === sl)
          return N(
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
        return B !== null ? null : f(m, r, "" + v, A);
      if (typeof v == "object" && v !== null) {
        switch (v.$$typeof) {
          case Yl:
            return v.key === B ? o(m, r, v, A) : null;
          case _l:
            return v.key === B ? y(m, r, v, A) : null;
          case Ol:
            return v = Za(v), g(m, r, v, A);
        }
        if (xl(v) || Nl(v))
          return B !== null ? null : x(m, r, v, A, null);
        if (typeof v.then == "function")
          return g(
            m,
            r,
            pu(v),
            A
          );
        if (v.$$typeof === sl)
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
    function S(m, r, v, A, B) {
      if (typeof A == "string" && A !== "" || typeof A == "number" || typeof A == "bigint")
        return m = m.get(v) || null, f(r, m, "" + A, B);
      if (typeof A == "object" && A !== null) {
        switch (A.$$typeof) {
          case Yl:
            return m = m.get(
              A.key === null ? v : A.key
            ) || null, o(r, m, A, B);
          case _l:
            return m = m.get(
              A.key === null ? v : A.key
            ) || null, y(r, m, A, B);
          case Ol:
            return A = Za(A), S(
              m,
              r,
              v,
              A,
              B
            );
        }
        if (xl(A) || Nl(A))
          return m = m.get(v) || null, x(r, m, A, B, null);
        if (typeof A.then == "function")
          return S(
            m,
            r,
            v,
            pu(A),
            B
          );
        if (A.$$typeof === sl)
          return S(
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
    function M(m, r, v, A) {
      for (var B = null, al = null, C = r, w = r = 0, F = null; C !== null && w < v.length; w++) {
        C.index > w ? (F = C, C = null) : F = C.sibling;
        var el = g(
          m,
          C,
          v[w],
          A
        );
        if (el === null) {
          C === null && (C = F);
          break;
        }
        l && C && el.alternate === null && t(m, C), r = u(el, r, w), al === null ? B = el : al.sibling = el, al = el, C = F;
      }
      if (w === v.length)
        return a(m, C), I && wt(m, w), B;
      if (C === null) {
        for (; w < v.length; w++)
          C = N(m, v[w], A), C !== null && (r = u(
            C,
            r,
            w
          ), al === null ? B = C : al.sibling = C, al = C);
        return I && wt(m, w), B;
      }
      for (C = e(C); w < v.length; w++)
        F = S(
          C,
          m,
          w,
          v[w],
          A
        ), F !== null && (l && F.alternate !== null && C.delete(
          F.key === null ? w : F.key
        ), r = u(
          F,
          r,
          w
        ), al === null ? B = F : al.sibling = F, al = F);
      return l && C.forEach(function(Ra) {
        return t(m, Ra);
      }), I && wt(m, w), B;
    }
    function Y(m, r, v, A) {
      if (v == null) throw Error(s(151));
      for (var B = null, al = null, C = r, w = r = 0, F = null, el = v.next(); C !== null && !el.done; w++, el = v.next()) {
        C.index > w ? (F = C, C = null) : F = C.sibling;
        var Ra = g(m, C, el.value, A);
        if (Ra === null) {
          C === null && (C = F);
          break;
        }
        l && C && Ra.alternate === null && t(m, C), r = u(Ra, r, w), al === null ? B = Ra : al.sibling = Ra, al = Ra, C = F;
      }
      if (el.done)
        return a(m, C), I && wt(m, w), B;
      if (C === null) {
        for (; !el.done; w++, el = v.next())
          el = N(m, el.value, A), el !== null && (r = u(el, r, w), al === null ? B = el : al.sibling = el, al = el);
        return I && wt(m, w), B;
      }
      for (C = e(C); !el.done; w++, el = v.next())
        el = S(C, m, w, el.value, A), el !== null && (l && el.alternate !== null && C.delete(el.key === null ? w : el.key), r = u(el, r, w), al === null ? B = el : al.sibling = el, al = el);
      return l && C.forEach(function(ym) {
        return t(m, ym);
      }), I && wt(m, w), B;
    }
    function pl(m, r, v, A) {
      if (typeof v == "object" && v !== null && v.type === ul && v.key === null && (v = v.props.children), typeof v == "object" && v !== null) {
        switch (v.$$typeof) {
          case Yl:
            l: {
              for (var B = v.key; r !== null; ) {
                if (r.key === B) {
                  if (B = v.type, B === ul) {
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
                  } else if (r.elementType === B || typeof B == "object" && B !== null && B.$$typeof === Ol && Za(B) === r.type) {
                    a(
                      m,
                      r.sibling
                    ), A = n(r, v.props), on(A, v), A.return = m, m = A;
                    break l;
                  }
                  a(m, r);
                  break;
                } else t(m, r);
                r = r.sibling;
              }
              v.type === ul ? (A = La(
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
              ), on(A, v), A.return = m, m = A);
            }
            return i(m);
          case _l:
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
              A = Qi(v, m.mode, A), A.return = m, m = A;
            }
            return i(m);
          case Ol:
            return v = Za(v), pl(
              m,
              r,
              v,
              A
            );
        }
        if (xl(v))
          return M(
            m,
            r,
            v,
            A
          );
        if (Nl(v)) {
          if (B = Nl(v), typeof B != "function") throw Error(s(150));
          return v = B.call(v), Y(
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
            pu(v),
            A
          );
        if (v.$$typeof === sl)
          return pl(
            m,
            r,
            hu(m, v),
            A
          );
        gu(m, v);
      }
      return typeof v == "string" && v !== "" || typeof v == "number" || typeof v == "bigint" ? (v = "" + v, r !== null && r.tag === 6 ? (a(m, r.sibling), A = n(r, v), A.return = m, m = A) : (a(m, r), A = Xi(v, m.mode, A), A.return = m, m = A), i(m)) : a(m, r);
    }
    return function(m, r, v, A) {
      try {
        sn = 0;
        var B = pl(
          m,
          r,
          v,
          A
        );
        return Ae = null, B;
      } catch (C) {
        if (C === xe || C === vu) throw C;
        var al = ht(29, C, null, m.mode);
        return al.lanes = A, al.return = m, al;
      }
    };
  }
  var wa = Ks(!0), ws = Ks(!1), va = !1;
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
  function ya(l) {
    return { lane: l, tag: 0, payload: null, callback: null, next: null };
  }
  function pa(l, t, a) {
    var e = l.updateQueue;
    if (e === null) return null;
    if (e = e.shared, (il & 2) !== 0) {
      var n = e.pending;
      return n === null ? t.next = t : (t.next = n.next, n.next = t), e.pending = t, t = su(l), Us(l, null, a), t;
    }
    return fu(l, e, t, a), su(l);
  }
  function rn(l, t, a) {
    if (t = t.updateQueue, t !== null && (t = t.shared, (a & 4194048) !== 0)) {
      var e = t.lanes;
      e &= l.pendingLanes, a |= e, t.lanes = a, Bf(l, a);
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
      var l = Ee;
      if (l !== null) throw l;
    }
  }
  function hn(l, t, a, e) {
    ec = !1;
    var n = l.updateQueue;
    va = !1;
    var u = n.firstBaseUpdate, i = n.lastBaseUpdate, f = n.shared.pending;
    if (f !== null) {
      n.shared.pending = null;
      var o = f, y = o.next;
      o.next = null, i === null ? u = y : i.next = y, i = o;
      var x = l.alternate;
      x !== null && (x = x.updateQueue, f = x.lastBaseUpdate, f !== i && (f === null ? x.firstBaseUpdate = y : f.next = y, x.lastBaseUpdate = o));
    }
    if (u !== null) {
      var N = n.baseState;
      i = 0, x = y = o = null, f = u;
      do {
        var g = f.lane & -536870913, S = g !== f.lane;
        if (S ? ($ & g) === g : (e & g) === g) {
          g !== 0 && g === Se && (ec = !0), x !== null && (x = x.next = {
            lane: 0,
            tag: f.tag,
            payload: f.payload,
            callback: null,
            next: null
          });
          l: {
            var M = l, Y = f;
            g = t;
            var pl = a;
            switch (Y.tag) {
              case 1:
                if (M = Y.payload, typeof M == "function") {
                  N = M.call(pl, N, g);
                  break l;
                }
                N = M;
                break l;
              case 3:
                M.flags = M.flags & -65537 | 128;
              case 0:
                if (M = Y.payload, g = typeof M == "function" ? M.call(pl, N, g) : M, g == null) break l;
                N = H({}, N, g);
                break l;
              case 2:
                va = !0;
            }
          }
          g = f.callback, g !== null && (l.flags |= 64, S && (l.flags |= 8192), S = n.callbacks, S === null ? n.callbacks = [g] : S.push(g));
        } else
          S = {
            lane: g,
            tag: f.tag,
            payload: f.payload,
            callback: f.callback,
            next: null
          }, x === null ? (y = x = S, o = N) : x = x.next = S, i |= g;
        if (f = f.next, f === null) {
          if (f = n.shared.pending, f === null)
            break;
          S = f, f = S.next, S.next = null, n.lastBaseUpdate = S, n.shared.pending = null;
        }
      } while (!0);
      x === null && (o = N), n.baseState = o, n.firstBaseUpdate = y, n.lastBaseUpdate = x, u === null && (n.shared.lanes = 0), xa |= i, l.lanes = i, l.memoizedState = N;
    }
  }
  function Js(l, t) {
    if (typeof l != "function")
      throw Error(s(191, l));
    l.call(t);
  }
  function ks(l, t) {
    var a = l.callbacks;
    if (a !== null)
      for (l.callbacks = null, l = 0; l < a.length; l++)
        Js(a[l], t);
  }
  var Te = d(null), bu = d(0);
  function Ws(l, t) {
    l = ea, O(bu, l), O(Te, t), ea = l | t.baseLanes;
  }
  function nc() {
    O(bu, ea), O(Te, Te.current);
  }
  function uc() {
    ea = bu.current, z(Te), z(bu);
  }
  var mt = d(null), _t = null;
  function ga(l) {
    var t = l.alternate;
    O(Rl, Rl.current & 1), O(mt, l), _t === null && (t === null || Te.current !== null || t.memoizedState !== null) && (_t = l);
  }
  function ic(l) {
    O(Rl, Rl.current), O(mt, l), _t === null && (_t = l);
  }
  function $s(l) {
    l.tag === 22 ? (O(Rl, Rl.current), O(mt, l), _t === null && (_t = l)) : ba();
  }
  function ba() {
    O(Rl, Rl.current), O(mt, mt.current);
  }
  function vt(l) {
    z(mt), _t === l && (_t = null), z(Rl);
  }
  var Rl = d(0);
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
  var Wt = 0, K = null, vl = null, Hl = null, Eu = !1, ze = !1, Ja = !1, xu = 0, mn = 0, Ne = null, ih = 0;
  function Ul() {
    throw Error(s(321));
  }
  function cc(l, t) {
    if (t === null) return !1;
    for (var a = 0; a < t.length && a < l.length; a++)
      if (!dt(l[a], t[a])) return !1;
    return !0;
  }
  function fc(l, t, a, e, n, u) {
    return Wt = u, K = t, t.memoizedState = null, t.updateQueue = null, t.lanes = 0, b.H = l === null || l.memoizedState === null ? jo : Ac, Ja = !1, u = a(e, n), Ja = !1, ze && (u = Is(
      t,
      a,
      e,
      n
    )), Fs(l), u;
  }
  function Fs(l) {
    b.H = pn;
    var t = vl !== null && vl.next !== null;
    if (Wt = 0, Hl = vl = K = null, Eu = !1, mn = 0, Ne = null, t) throw Error(s(300));
    l === null || ql || (l = l.dependencies, l !== null && du(l) && (ql = !0));
  }
  function Is(l, t, a, e) {
    K = l;
    var n = 0;
    do {
      if (ze && (Ne = null), mn = 0, ze = !1, 25 <= n) throw Error(s(301));
      if (n += 1, Hl = vl = null, l.updateQueue != null) {
        var u = l.updateQueue;
        u.lastEffect = null, u.events = null, u.stores = null, u.memoCache != null && (u.memoCache.index = 0);
      }
      b.H = Ho, u = t(a, e);
    } while (ze);
    return u;
  }
  function ch() {
    var l = b.H, t = l.useState()[0];
    return t = typeof t.then == "function" ? vn(t) : t, l = l.useState()[0], (vl !== null ? vl.memoizedState : null) !== l && (K.flags |= 1024), t;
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
    Wt = 0, Hl = vl = K = null, ze = !1, mn = xu = 0, Ne = null;
  }
  function Il() {
    var l = {
      memoizedState: null,
      baseState: null,
      baseQueue: null,
      queue: null,
      next: null
    };
    return Hl === null ? K.memoizedState = Hl = l : Hl = Hl.next = l, Hl;
  }
  function Cl() {
    if (vl === null) {
      var l = K.alternate;
      l = l !== null ? l.memoizedState : null;
    } else l = vl.next;
    var t = Hl === null ? K.memoizedState : Hl.next;
    if (t !== null)
      Hl = t, vl = l;
    else {
      if (l === null)
        throw K.alternate === null ? Error(s(467)) : Error(s(310));
      vl = l, l = {
        memoizedState: vl.memoizedState,
        baseState: vl.baseState,
        baseQueue: vl.baseQueue,
        queue: vl.queue,
        next: null
      }, Hl === null ? K.memoizedState = Hl = l : Hl = Hl.next = l;
    }
    return Hl;
  }
  function Au() {
    return { lastEffect: null, events: null, stores: null, memoCache: null };
  }
  function vn(l) {
    var t = mn;
    return mn += 1, Ne === null && (Ne = []), l = Qs(Ne, l, t), t = K, (Hl === null ? t.memoizedState : Hl.next) === null && (t = t.alternate, b.H = t === null || t.memoizedState === null ? jo : Ac), l;
  }
  function Tu(l) {
    if (l !== null && typeof l == "object") {
      if (typeof l.then == "function") return vn(l);
      if (l.$$typeof === sl) return Jl(l);
    }
    throw Error(s(438, String(l)));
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
        a[e] = $l;
    return t.index++, a;
  }
  function $t(l, t) {
    return typeof t == "function" ? t(l) : t;
  }
  function zu(l) {
    var t = Cl();
    return hc(t, vl, l);
  }
  function hc(l, t, a) {
    var e = l.queue;
    if (e === null) throw Error(s(311));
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
      var f = i = null, o = null, y = t, x = !1;
      do {
        var N = y.lane & -536870913;
        if (N !== y.lane ? ($ & N) === N : (Wt & N) === N) {
          var g = y.revertLane;
          if (g === 0)
            o !== null && (o = o.next = {
              lane: 0,
              revertLane: 0,
              gesture: null,
              action: y.action,
              hasEagerState: y.hasEagerState,
              eagerState: y.eagerState,
              next: null
            }), N === Se && (x = !0);
          else if ((Wt & g) === g) {
            y = y.next, g === Se && (x = !0);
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
            }, o === null ? (f = o = N, i = u) : o = o.next = N, K.lanes |= g, xa |= g;
          N = y.action, Ja && a(u, N), u = y.hasEagerState ? y.eagerState : a(u, N);
        } else
          g = {
            lane: N,
            revertLane: y.revertLane,
            gesture: y.gesture,
            action: y.action,
            hasEagerState: y.hasEagerState,
            eagerState: y.eagerState,
            next: null
          }, o === null ? (f = o = g, i = u) : o = o.next = g, K.lanes |= N, xa |= N;
        y = y.next;
      } while (y !== null && y !== t);
      if (o === null ? i = u : o.next = f, !dt(u, l.memoizedState) && (ql = !0, x && (a = Ee, a !== null)))
        throw a;
      l.memoizedState = u, l.baseState = i, l.baseQueue = o, e.lastRenderedState = u;
    }
    return n === null && (e.lanes = 0), [l.memoizedState, e.dispatch];
  }
  function mc(l) {
    var t = Cl(), a = t.queue;
    if (a === null) throw Error(s(311));
    a.lastRenderedReducer = l;
    var e = a.dispatch, n = a.pending, u = t.memoizedState;
    if (n !== null) {
      a.pending = null;
      var i = n = n.next;
      do
        u = l(u, i.action), i = i.next;
      while (i !== n);
      dt(u, t.memoizedState) || (ql = !0), t.memoizedState = u, t.baseQueue === null && (t.baseState = u), a.lastRenderedState = u;
    }
    return [u, e];
  }
  function Ps(l, t, a) {
    var e = K, n = Cl(), u = I;
    if (u) {
      if (a === void 0) throw Error(s(407));
      a = a();
    } else a = t();
    var i = !dt(
      (vl || n).memoizedState,
      a
    );
    if (i && (n.memoizedState = a, ql = !0), n = n.queue, pc(ao.bind(null, e, n, l), [
      l
    ]), n.getSnapshot !== t || i || Hl !== null && Hl.memoizedState.tag & 1) {
      if (e.flags |= 2048, _e(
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
      ), gl === null) throw Error(s(349));
      u || (Wt & 127) !== 0 || lo(e, t, a);
    }
    return a;
  }
  function lo(l, t, a) {
    l.flags |= 16384, l = { getSnapshot: t, value: a }, t = K.updateQueue, t === null ? (t = Au(), K.updateQueue = t, t.stores = [l]) : (a = t.stores, a === null ? t.stores = [l] : a.push(l));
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
    var t = Ya(l, 2);
    t !== null && ct(t, l, 2);
  }
  function vc(l) {
    var t = Il();
    if (typeof l == "function") {
      var a = l;
      if (l = a(), Ja) {
        fa(!0);
        try {
          a();
        } finally {
          fa(!1);
        }
      }
    }
    return t.memoizedState = t.baseState = l, t.queue = {
      pending: null,
      lanes: 0,
      dispatch: null,
      lastRenderedReducer: $t,
      lastRenderedState: l
    }, t;
  }
  function uo(l, t, a, e) {
    return l.baseState = a, hc(
      l,
      vl,
      typeof e == "function" ? e : $t
    );
  }
  function fh(l, t, a, e, n) {
    if (Ou(l)) throw Error(s(485));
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
      b.T !== null ? a(!0) : u.isTransition = !1, e(u), a = t.pending, a === null ? (u.next = t.pending = u, io(t, u)) : (u.next = a.next, t.pending = a.next = u);
    }
  }
  function io(l, t) {
    var a = t.action, e = t.payload, n = l.state;
    if (t.isTransition) {
      var u = b.T, i = {};
      b.T = i;
      try {
        var f = a(n, e), o = b.S;
        o !== null && o(i, f), co(l, t, f);
      } catch (y) {
        yc(l, t, y);
      } finally {
        u !== null && i.types !== null && (u.types = i.types), b.T = u;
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
    if (I) {
      var a = gl.formState;
      if (a !== null) {
        l: {
          var e = K;
          if (I) {
            if (bl) {
              t: {
                for (var n = bl, u = Nt; n.nodeType !== 8; ) {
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
                bl = Ot(
                  n.nextSibling
                ), e = n.data === "F!";
                break l;
              }
            }
            ha(e);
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
      K,
      e
    ), e.dispatch = a, e = vc(!1), u = xc.bind(
      null,
      K,
      !1,
      e.queue
    ), e = Il(), n = {
      state: t,
      dispatch: null,
      action: l,
      pending: null
    }, e.queue = n, a = fh.bind(
      null,
      K,
      n,
      u,
      a
    ), n.dispatch = a, e.memoizedState = l, [t, a, !1];
  }
  function ho(l) {
    var t = Cl();
    return mo(t, vl, l);
  }
  function mo(l, t, a) {
    if (t = hc(
      l,
      t,
      oo
    )[0], l = zu($t)[0], typeof t == "object" && t !== null && typeof t.then == "function")
      try {
        var e = vn(t);
      } catch (i) {
        throw i === xe ? vu : i;
      }
    else e = t;
    t = Cl();
    var n = t.queue, u = n.dispatch;
    return a !== t.memoizedState && (K.flags |= 2048, _e(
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
    var t = Cl(), a = vl;
    if (a !== null)
      return mo(t, a, l);
    Cl(), t = t.memoizedState, a = Cl();
    var e = a.queue.dispatch;
    return a.memoizedState = l, [t, e, !1];
  }
  function _e(l, t, a, e) {
    return l = { tag: l, create: a, deps: e, inst: t, next: null }, t = K.updateQueue, t === null && (t = Au(), K.updateQueue = t), a = t.lastEffect, a === null ? t.lastEffect = l.next = l : (e = a.next, a.next = l, l.next = e, t.lastEffect = l), l;
  }
  function yo() {
    return Cl().memoizedState;
  }
  function Nu(l, t, a, e) {
    var n = Il();
    K.flags |= l, n.memoizedState = _e(
      1 | t,
      { destroy: void 0 },
      a,
      e === void 0 ? null : e
    );
  }
  function _u(l, t, a, e) {
    var n = Cl();
    e = e === void 0 ? null : e;
    var u = n.memoizedState.inst;
    vl !== null && e !== null && cc(e, vl.memoizedState.deps) ? n.memoizedState = _e(t, u, a, e) : (K.flags |= l, n.memoizedState = _e(
      1 | t,
      u,
      a,
      e
    ));
  }
  function po(l, t) {
    Nu(8390656, 8, l, t);
  }
  function pc(l, t) {
    _u(2048, 8, l, t);
  }
  function oh(l) {
    K.flags |= 4;
    var t = K.updateQueue;
    if (t === null)
      t = Au(), K.updateQueue = t, t.events = [l];
    else {
      var a = t.events;
      a === null ? t.events = [l] : a.push(l);
    }
  }
  function go(l) {
    var t = Cl().memoizedState;
    return oh({ ref: t, nextImpl: l }), function() {
      if ((il & 2) !== 0) throw Error(s(440));
      return t.impl.apply(void 0, arguments);
    };
  }
  function bo(l, t) {
    return _u(4, 2, l, t);
  }
  function So(l, t) {
    return _u(4, 4, l, t);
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
    a = a != null ? a.concat([l]) : null, _u(4, 4, Eo.bind(null, t, l), a);
  }
  function gc() {
  }
  function Ao(l, t) {
    var a = Cl();
    t = t === void 0 ? null : t;
    var e = a.memoizedState;
    return t !== null && cc(t, e[1]) ? e[0] : (a.memoizedState = [l, t], l);
  }
  function To(l, t) {
    var a = Cl();
    t = t === void 0 ? null : t;
    var e = a.memoizedState;
    if (t !== null && cc(t, e[1]))
      return e[0];
    if (e = l(), Ja) {
      fa(!0);
      try {
        l();
      } finally {
        fa(!1);
      }
    }
    return a.memoizedState = [e, t], e;
  }
  function bc(l, t, a) {
    return a === void 0 || (Wt & 1073741824) !== 0 && ($ & 261930) === 0 ? l.memoizedState = t : (l.memoizedState = a, l = zr(), K.lanes |= l, xa |= l, a);
  }
  function zo(l, t, a, e) {
    return dt(a, t) ? a : Te.current !== null ? (l = bc(l, a, e), dt(l, t) || (ql = !0), l) : (Wt & 42) === 0 || (Wt & 1073741824) !== 0 && ($ & 261930) === 0 ? (ql = !0, l.memoizedState = a) : (l = zr(), K.lanes |= l, xa |= l, t);
  }
  function No(l, t, a, e, n) {
    var u = _.p;
    _.p = u !== 0 && 8 > u ? u : 8;
    var i = b.T, f = {};
    b.T = f, xc(l, !1, t, a);
    try {
      var o = n(), y = b.S;
      if (y !== null && y(f, o), o !== null && typeof o == "object" && typeof o.then == "function") {
        var x = uh(
          o,
          e
        );
        yn(
          l,
          t,
          x,
          gt(l)
        );
      } else
        yn(
          l,
          t,
          e,
          gt(l)
        );
    } catch (N) {
      yn(
        l,
        t,
        { then: function() {
        }, status: "rejected", reason: N },
        gt()
      );
    } finally {
      _.p = u, i !== null && f.types !== null && (i.types = f.types), b.T = i;
    }
  }
  function rh() {
  }
  function Sc(l, t, a, e) {
    if (l.tag !== 5) throw Error(s(476));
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
        lastRenderedReducer: $t,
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
        lastRenderedReducer: $t,
        lastRenderedState: a
      },
      next: null
    }, l.memoizedState = t, l = l.alternate, l !== null && (l.memoizedState = t), t;
  }
  function Oo(l) {
    var t = _o(l);
    t.next === null && (t = l.alternate.memoizedState), yn(
      l,
      t.next.queue,
      {},
      gt()
    );
  }
  function Ec() {
    return Jl(Cn);
  }
  function Uo() {
    return Cl().memoizedState;
  }
  function Do() {
    return Cl().memoizedState;
  }
  function dh(l) {
    for (var t = l.return; t !== null; ) {
      switch (t.tag) {
        case 24:
        case 3:
          var a = gt();
          l = ya(a);
          var e = pa(t, l, a);
          e !== null && (ct(e, t, a), rn(e, t, a)), t = { cache: $i() }, l.payload = t;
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
    }, Ou(l) ? Ro(t, a) : (a = Li(l, t, a, e), a !== null && (ct(a, l, e), Co(a, t, e)));
  }
  function Mo(l, t, a) {
    var e = gt();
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
    if (Ou(l)) Ro(t, n);
    else {
      var u = l.alternate;
      if (l.lanes === 0 && (u === null || u.lanes === 0) && (u = t.lastRenderedReducer, u !== null))
        try {
          var i = t.lastRenderedState, f = u(i, a);
          if (n.hasEagerState = !0, n.eagerState = f, dt(f, i))
            return fu(l, t, n, 0), gl === null && cu(), !1;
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
    }, Ou(l)) {
      if (t) throw Error(s(479));
    } else
      t = Li(
        l,
        a,
        e,
        2
      ), t !== null && ct(t, l, 2);
  }
  function Ou(l) {
    var t = l.alternate;
    return l === K || t !== null && t === K;
  }
  function Ro(l, t) {
    ze = Eu = !0;
    var a = l.pending;
    a === null ? t.next = t : (t.next = a.next, a.next = t), l.pending = t;
  }
  function Co(l, t, a) {
    if ((a & 4194048) !== 0) {
      var e = t.lanes;
      e &= l.pendingLanes, a |= e, t.lanes = a, Bf(l, a);
    }
  }
  var pn = {
    readContext: Jl,
    use: Tu,
    useCallback: Ul,
    useContext: Ul,
    useEffect: Ul,
    useImperativeHandle: Ul,
    useLayoutEffect: Ul,
    useInsertionEffect: Ul,
    useMemo: Ul,
    useReducer: Ul,
    useRef: Ul,
    useState: Ul,
    useDebugValue: Ul,
    useDeferredValue: Ul,
    useTransition: Ul,
    useSyncExternalStore: Ul,
    useId: Ul,
    useHostTransitionStatus: Ul,
    useFormState: Ul,
    useActionState: Ul,
    useOptimistic: Ul,
    useMemoCache: Ul,
    useCacheRefresh: Ul
  };
  pn.useEffectEvent = Ul;
  var jo = {
    readContext: Jl,
    use: Tu,
    useCallback: function(l, t) {
      return Il().memoizedState = [
        l,
        t === void 0 ? null : t
      ], l;
    },
    useContext: Jl,
    useEffect: po,
    useImperativeHandle: function(l, t, a) {
      a = a != null ? a.concat([l]) : null, Nu(
        4194308,
        4,
        Eo.bind(null, t, l),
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
      var a = Il();
      t = t === void 0 ? null : t;
      var e = l();
      if (Ja) {
        fa(!0);
        try {
          l();
        } finally {
          fa(!1);
        }
      }
      return a.memoizedState = [e, t], e;
    },
    useReducer: function(l, t, a) {
      var e = Il();
      if (a !== void 0) {
        var n = a(t);
        if (Ja) {
          fa(!0);
          try {
            a(t);
          } finally {
            fa(!1);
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
        K,
        l
      ), [e.memoizedState, l];
    },
    useRef: function(l) {
      var t = Il();
      return l = { current: l }, t.memoizedState = l;
    },
    useState: function(l) {
      l = vc(l);
      var t = l.queue, a = Mo.bind(null, K, t);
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
        K,
        l.queue,
        !0,
        !1
      ), Il().memoizedState = l, [!1, l];
    },
    useSyncExternalStore: function(l, t, a) {
      var e = K, n = Il();
      if (I) {
        if (a === void 0)
          throw Error(s(407));
        a = a();
      } else {
        if (a = t(), gl === null)
          throw Error(s(349));
        ($ & 127) !== 0 || lo(e, t, a);
      }
      n.memoizedState = a;
      var u = { value: a, getSnapshot: t };
      return n.queue = u, po(ao.bind(null, e, u, l), [
        l
      ]), e.flags |= 2048, _e(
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
      var l = Il(), t = gl.identifierPrefix;
      if (I) {
        var a = qt, e = Ht;
        a = (e & ~(1 << 32 - rt(e) - 1)).toString(32) + a, t = "_" + t + "R_" + a, a = xu++, 0 < a && (t += "H" + a.toString(32)), t += "_";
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
        K,
        !0,
        a
      ), a.dispatch = t, [l, t];
    },
    useMemoCache: dc,
    useCacheRefresh: function() {
      return Il().memoizedState = dh.bind(
        null,
        K
      );
    },
    useEffectEvent: function(l) {
      var t = Il(), a = { impl: l };
      return t.memoizedState = a, function() {
        if ((il & 2) !== 0)
          throw Error(s(440));
        return a.impl.apply(void 0, arguments);
      };
    }
  }, Ac = {
    readContext: Jl,
    use: Tu,
    useCallback: Ao,
    useContext: Jl,
    useEffect: pc,
    useImperativeHandle: xo,
    useInsertionEffect: bo,
    useLayoutEffect: So,
    useMemo: To,
    useReducer: zu,
    useRef: yo,
    useState: function() {
      return zu($t);
    },
    useDebugValue: gc,
    useDeferredValue: function(l, t) {
      var a = Cl();
      return zo(
        a,
        vl.memoizedState,
        l,
        t
      );
    },
    useTransition: function() {
      var l = zu($t)[0], t = Cl().memoizedState;
      return [
        typeof l == "boolean" ? l : vn(l),
        t
      ];
    },
    useSyncExternalStore: Ps,
    useId: Uo,
    useHostTransitionStatus: Ec,
    useFormState: ho,
    useActionState: ho,
    useOptimistic: function(l, t) {
      var a = Cl();
      return uo(a, vl, l, t);
    },
    useMemoCache: dc,
    useCacheRefresh: Do
  };
  Ac.useEffectEvent = go;
  var Ho = {
    readContext: Jl,
    use: Tu,
    useCallback: Ao,
    useContext: Jl,
    useEffect: pc,
    useImperativeHandle: xo,
    useInsertionEffect: bo,
    useLayoutEffect: So,
    useMemo: To,
    useReducer: mc,
    useRef: yo,
    useState: function() {
      return mc($t);
    },
    useDebugValue: gc,
    useDeferredValue: function(l, t) {
      var a = Cl();
      return vl === null ? bc(a, l, t) : zo(
        a,
        vl.memoizedState,
        l,
        t
      );
    },
    useTransition: function() {
      var l = mc($t)[0], t = Cl().memoizedState;
      return [
        typeof l == "boolean" ? l : vn(l),
        t
      ];
    },
    useSyncExternalStore: Ps,
    useId: Uo,
    useHostTransitionStatus: Ec,
    useFormState: vo,
    useActionState: vo,
    useOptimistic: function(l, t) {
      var a = Cl();
      return vl !== null ? uo(a, vl, l, t) : (a.baseState = l, [l, a.queue.dispatch]);
    },
    useMemoCache: dc,
    useCacheRefresh: Do
  };
  Ho.useEffectEvent = go;
  function Tc(l, t, a, e) {
    t = l.memoizedState, a = a(e, t), a = a == null ? t : H({}, t, a), l.memoizedState = a, l.lanes === 0 && (l.updateQueue.baseState = a);
  }
  var zc = {
    enqueueSetState: function(l, t, a) {
      l = l._reactInternals;
      var e = gt(), n = ya(e);
      n.payload = t, a != null && (n.callback = a), t = pa(l, n, e), t !== null && (ct(t, l, e), rn(t, l, e));
    },
    enqueueReplaceState: function(l, t, a) {
      l = l._reactInternals;
      var e = gt(), n = ya(e);
      n.tag = 1, n.payload = t, a != null && (n.callback = a), t = pa(l, n, e), t !== null && (ct(t, l, e), rn(t, l, e));
    },
    enqueueForceUpdate: function(l, t) {
      l = l._reactInternals;
      var a = gt(), e = ya(a);
      e.tag = 2, t != null && (e.callback = t), t = pa(l, e, a), t !== null && (ct(t, l, a), rn(t, l, a));
    }
  };
  function qo(l, t, a, e, n, u, i) {
    return l = l.stateNode, typeof l.shouldComponentUpdate == "function" ? l.shouldComponentUpdate(e, u, i) : t.prototype && t.prototype.isPureReactComponent ? !an(a, e) || !an(n, u) : !0;
  }
  function Bo(l, t, a, e) {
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
      a === t && (a = H({}, a));
      for (var n in l)
        a[n] === void 0 && (a[n] = l[n]);
    }
    return a;
  }
  function Yo(l) {
    iu(l);
  }
  function Lo(l) {
    console.error(l);
  }
  function Go(l) {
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
    return a = ya(a), a.tag = 3, a.payload = { element: null }, a.callback = function() {
      Uu(l, t);
    }, a;
  }
  function Qo(l) {
    return l = ya(l), l.tag = 3, l;
  }
  function Vo(l, t, a, e) {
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
      Xo(t, a, e), typeof n != "function" && (Aa === null ? Aa = /* @__PURE__ */ new Set([this]) : Aa.add(this));
      var f = e.stack;
      this.componentDidCatch(e.value, {
        componentStack: f !== null ? f : ""
      });
    });
  }
  function mh(l, t, a, e, n) {
    if (a.flags |= 32768, e !== null && typeof e == "object" && typeof e.then == "function") {
      if (t = a.alternate, t !== null && be(
        t,
        a,
        n,
        !0
      ), a = mt.current, a !== null) {
        switch (a.tag) {
          case 31:
          case 13:
            return _t === null ? Xu() : a.alternate === null && Dl === 0 && (Dl = 3), a.flags &= -257, a.flags |= 65536, a.lanes = n, e === yu ? a.flags |= 16384 : (t = a.updateQueue, t === null ? a.updateQueue = /* @__PURE__ */ new Set([e]) : t.add(e), Fc(l, e, n)), !1;
          case 22:
            return a.flags |= 65536, e === yu ? a.flags |= 16384 : (t = a.updateQueue, t === null ? (t = {
              transitions: null,
              markerInstances: null,
              retryQueue: /* @__PURE__ */ new Set([e])
            }, a.updateQueue = t) : (a = t.retryQueue, a === null ? t.retryQueue = /* @__PURE__ */ new Set([e]) : a.add(e)), Fc(l, e, n)), !1;
        }
        throw Error(s(435, a.tag));
      }
      return Fc(l, e, n), Xu(), !1;
    }
    if (I)
      return t = mt.current, t !== null ? ((t.flags & 65536) === 0 && (t.flags |= 256), t.flags |= 65536, t.lanes = n, e !== Ki && (l = Error(s(422), { cause: e }), un(At(l, a)))) : (e !== Ki && (t = Error(s(423), {
        cause: e
      }), un(
        At(t, a)
      )), l = l.current.alternate, l.flags |= 65536, n &= -n, l.lanes |= n, e = At(e, a), n = Nc(
        l.stateNode,
        e,
        n
      ), ac(l, n), Dl !== 4 && (Dl = 2)), !1;
    var u = Error(s(520), { cause: e });
    if (u = At(u, a), zn === null ? zn = [u] : zn.push(u), Dl !== 4 && (Dl = 2), t === null) return !0;
    e = At(e, a), a = t;
    do {
      switch (a.tag) {
        case 3:
          return a.flags |= 65536, l = n & -n, a.lanes |= l, l = Nc(a.stateNode, e, l), ac(a, l), !1;
        case 1:
          if (t = a.type, u = a.stateNode, (a.flags & 128) === 0 && (typeof t.getDerivedStateFromError == "function" || u !== null && typeof u.componentDidCatch == "function" && (Aa === null || !Aa.has(u))))
            return a.flags |= 65536, n &= -n, a.lanes |= n, n = Qo(n), Vo(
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
  var _c = Error(s(461)), ql = !1;
  function kl(l, t, a, e) {
    t.child = l === null ? ws(t, null, a, e) : wa(
      t,
      l.child,
      a,
      e
    );
  }
  function Zo(l, t, a, e, n) {
    a = a.render;
    var u = t.ref;
    if ("ref" in e) {
      var i = {};
      for (var f in e)
        f !== "ref" && (i[f] = e[f]);
    } else i = e;
    return Qa(t), e = fc(
      l,
      t,
      a,
      i,
      u,
      n
    ), f = sc(), l !== null && !ql ? (oc(l, t, n), Ft(l, t, n)) : (I && f && Vi(t), t.flags |= 1, kl(l, t, e, n), t.child);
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
  function wo(l, t, a, e, n) {
    if (l !== null) {
      var u = l.memoizedProps;
      if (an(u, e) && l.ref === t.ref)
        if (ql = !1, t.pendingProps = e = u, Hc(l, n))
          (l.flags & 131072) !== 0 && (ql = !0);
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
        t.memoizedState = { baseLanes: 0, cachePool: null }, l !== null && mu(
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
      u !== null ? (mu(t, u.cachePool), Ws(t, u), ba(), t.memoizedState = null) : (l !== null && mu(t, null), nc(), ba());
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
  function ko(l, t, a, e, n) {
    var u = Ii();
    return u = u === null ? null : { parent: jl._currentValue, pool: u }, t.memoizedState = {
      baseLanes: a,
      cachePool: u
    }, l !== null && mu(t, null), nc(), $s(t), l !== null && be(l, t, e, !0), t.childLanes = n, null;
  }
  function Du(l, t) {
    return t = Ru(
      { mode: t.mode, children: t.children },
      l.mode
    ), t.ref = l.ref, l.child = t, t.return = l, t;
  }
  function Wo(l, t, a) {
    return wa(t, l.child, null, a), l = Du(t, t.pendingProps), l.flags |= 2, vt(t), t.memoizedState = null, l;
  }
  function vh(l, t, a) {
    var e = t.pendingProps, n = (t.flags & 128) !== 0;
    if (t.flags &= -129, l === null) {
      if (I) {
        if (e.mode === "hidden")
          return l = Du(t, e), t.lanes = 536870912, gn(null, l);
        if (ic(t), (l = bl) ? (l = cd(
          l,
          Nt
        ), l = l !== null && l.data === "&" ? l : null, l !== null && (t.memoizedState = {
          dehydrated: l,
          treeContext: ra !== null ? { id: Ht, overflow: qt } : null,
          retryLane: 536870912,
          hydrationErrors: null
        }, a = Ms(l), a.return = t, t.child = a, wl = t, bl = null)) : l = null, l === null) throw ha(t);
        return t.lanes = 536870912, null;
      }
      return Du(t, e);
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
        else throw Error(s(558));
      else if (ql || be(l, t, a, !1), n = (a & l.childLanes) !== 0, ql || n) {
        if (e = gl, e !== null && (i = Yf(e, a), i !== 0 && i !== u.retryLane))
          throw u.retryLane = i, Ya(l, i), ct(e, l, i), _c;
        Xu(), t = Wo(
          l,
          t,
          a
        );
      } else
        l = u.treeContext, bl = Ot(i.nextSibling), wl = t, I = !0, da = null, Nt = !1, l !== null && js(t, l), t = Du(t, e), t.flags |= 4096;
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
        throw Error(s(284));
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
    ), e = sc(), l !== null && !ql ? (oc(l, t, n), Ft(l, t, n)) : (I && e && Vi(t), t.flags |= 1, kl(l, t, a, n), t.child);
  }
  function $o(l, t, a, e, n, u) {
    return Qa(t), t.updateQueue = null, a = Is(
      t,
      e,
      a,
      n
    ), Fs(l), e = sc(), l !== null && !ql ? (oc(l, t, u), Ft(l, t, u)) : (I && e && Vi(t), t.flags |= 1, kl(l, t, a, u), t.child);
  }
  function Fo(l, t, a, e, n) {
    if (Qa(t), t.stateNode === null) {
      var u = ve, i = a.contextType;
      typeof i == "object" && i !== null && (u = Jl(i)), u = new a(e, u), t.memoizedState = u.state !== null && u.state !== void 0 ? u.state : null, u.updater = zc, t.stateNode = u, u._reactInternals = t, u = t.stateNode, u.props = e, u.state = t.memoizedState, u.refs = {}, lc(t), i = a.contextType, u.context = typeof i == "object" && i !== null ? Jl(i) : ve, u.state = t.memoizedState, i = a.getDerivedStateFromProps, typeof i == "function" && (Tc(
        t,
        a,
        i,
        e
      ), u.state = t.memoizedState), typeof a.getDerivedStateFromProps == "function" || typeof u.getSnapshotBeforeUpdate == "function" || typeof u.UNSAFE_componentWillMount != "function" && typeof u.componentWillMount != "function" || (i = u.state, typeof u.componentWillMount == "function" && u.componentWillMount(), typeof u.UNSAFE_componentWillMount == "function" && u.UNSAFE_componentWillMount(), i !== u.state && zc.enqueueReplaceState(u, u.state, null), hn(t, e, u, n), dn(), u.state = t.memoizedState), typeof u.componentDidMount == "function" && (t.flags |= 4194308), e = !0;
    } else if (l === null) {
      u = t.stateNode;
      var f = t.memoizedProps, o = ka(a, f);
      u.props = o;
      var y = u.context, x = a.contextType;
      i = ve, typeof x == "object" && x !== null && (i = Jl(x));
      var N = a.getDerivedStateFromProps;
      x = typeof N == "function" || typeof u.getSnapshotBeforeUpdate == "function", f = t.pendingProps !== f, x || typeof u.UNSAFE_componentWillReceiveProps != "function" && typeof u.componentWillReceiveProps != "function" || (f || y !== i) && Bo(
        t,
        u,
        e,
        i
      ), va = !1;
      var g = t.memoizedState;
      u.state = g, hn(t, e, u, n), dn(), y = t.memoizedState, f || g !== y || va ? (typeof N == "function" && (Tc(
        t,
        a,
        N,
        e
      ), y = t.memoizedState), (o = va || qo(
        t,
        a,
        o,
        e,
        g,
        y,
        i
      )) ? (x || typeof u.UNSAFE_componentWillMount != "function" && typeof u.componentWillMount != "function" || (typeof u.componentWillMount == "function" && u.componentWillMount(), typeof u.UNSAFE_componentWillMount == "function" && u.UNSAFE_componentWillMount()), typeof u.componentDidMount == "function" && (t.flags |= 4194308)) : (typeof u.componentDidMount == "function" && (t.flags |= 4194308), t.memoizedProps = e, t.memoizedState = y), u.props = e, u.state = y, u.context = i, e = o) : (typeof u.componentDidMount == "function" && (t.flags |= 4194308), e = !1);
    } else {
      u = t.stateNode, tc(l, t), i = t.memoizedProps, x = ka(a, i), u.props = x, N = t.pendingProps, g = u.context, y = a.contextType, o = ve, typeof y == "object" && y !== null && (o = Jl(y)), f = a.getDerivedStateFromProps, (y = typeof f == "function" || typeof u.getSnapshotBeforeUpdate == "function") || typeof u.UNSAFE_componentWillReceiveProps != "function" && typeof u.componentWillReceiveProps != "function" || (i !== N || g !== o) && Bo(
        t,
        u,
        e,
        o
      ), va = !1, g = t.memoizedState, u.state = g, hn(t, e, u, n), dn();
      var S = t.memoizedState;
      i !== N || g !== S || va || l !== null && l.dependencies !== null && du(l.dependencies) ? (typeof f == "function" && (Tc(
        t,
        a,
        f,
        e
      ), S = t.memoizedState), (x = va || qo(
        t,
        a,
        x,
        e,
        g,
        S,
        o
      ) || l !== null && l.dependencies !== null && du(l.dependencies)) ? (y || typeof u.UNSAFE_componentWillUpdate != "function" && typeof u.componentWillUpdate != "function" || (typeof u.componentWillUpdate == "function" && u.componentWillUpdate(e, S, o), typeof u.UNSAFE_componentWillUpdate == "function" && u.UNSAFE_componentWillUpdate(
        e,
        S,
        o
      )), typeof u.componentDidUpdate == "function" && (t.flags |= 4), typeof u.getSnapshotBeforeUpdate == "function" && (t.flags |= 1024)) : (typeof u.componentDidUpdate != "function" || i === l.memoizedProps && g === l.memoizedState || (t.flags |= 4), typeof u.getSnapshotBeforeUpdate != "function" || i === l.memoizedProps && g === l.memoizedState || (t.flags |= 1024), t.memoizedProps = e, t.memoizedState = S), u.props = e, u.state = S, u.context = o, e = x) : (typeof u.componentDidUpdate != "function" || i === l.memoizedProps && g === l.memoizedState || (t.flags |= 4), typeof u.getSnapshotBeforeUpdate != "function" || i === l.memoizedProps && g === l.memoizedState || (t.flags |= 1024), e = !1);
    }
    return u = e, Mu(l, t), e = (t.flags & 128) !== 0, u || e ? (u = t.stateNode, a = e && typeof a.getDerivedStateFromError != "function" ? null : u.render(), t.flags |= 1, l !== null && e ? (t.child = wa(
      t,
      l.child,
      null,
      n
    ), t.child = wa(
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
  function Io(l, t, a, e) {
    return Ga(), t.flags |= 256, kl(l, t, a, e), t.child;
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
    if ((i = u) || (i = l !== null && l.memoizedState === null ? !1 : (Rl.current & 2) !== 0), i && (n = !0, t.flags &= -129), i = (t.flags & 32) !== 0, t.flags &= -33, l === null) {
      if (I) {
        if (n ? ga(t) : ba(), (l = bl) ? (l = cd(
          l,
          Nt
        ), l = l !== null && l.data !== "&" ? l : null, l !== null && (t.memoizedState = {
          dehydrated: l,
          treeContext: ra !== null ? { id: Ht, overflow: qt } : null,
          retryLane: 536870912,
          hydrationErrors: null
        }, a = Ms(l), a.return = t, t.child = a, wl = t, bl = null)) : l = null, l === null) throw ha(t);
        return mf(l) ? t.lanes = 32 : t.lanes = 536870912, null;
      }
      var f = e.children;
      return e = e.fallback, n ? (ba(), n = t.mode, f = Ru(
        { mode: "hidden", children: f },
        n
      ), e = La(
        e,
        n,
        a,
        null
      ), f.return = t, e.return = t, f.sibling = e, t.child = f, e = t.child, e.memoizedState = Dc(a), e.childLanes = Mc(
        l,
        i,
        a
      ), t.memoizedState = Uc, gn(null, e)) : (ga(t), Rc(t, f));
    }
    var o = l.memoizedState;
    if (o !== null && (f = o.dehydrated, f !== null)) {
      if (u)
        t.flags & 256 ? (ga(t), t.flags &= -257, t = Cc(
          l,
          t,
          a
        )) : t.memoizedState !== null ? (ba(), t.child = l.child, t.flags |= 128, t = null) : (ba(), f = e.fallback, n = t.mode, e = Ru(
          { mode: "visible", children: e.children },
          n
        ), f = La(
          f,
          n,
          a,
          null
        ), f.flags |= 2, e.return = t, f.return = t, e.sibling = f, t.child = e, wa(
          t,
          l.child,
          null,
          a
        ), e = t.child, e.memoizedState = Dc(a), e.childLanes = Mc(
          l,
          i,
          a
        ), t.memoizedState = Uc, t = gn(null, e));
      else if (ga(t), mf(f)) {
        if (i = f.nextSibling && f.nextSibling.dataset, i) var y = i.dgst;
        i = y, e = Error(s(419)), e.stack = "", e.digest = i, un({ value: e, source: null, stack: null }), t = Cc(
          l,
          t,
          a
        );
      } else if (ql || be(l, t, a, !1), i = (a & l.childLanes) !== 0, ql || i) {
        if (i = gl, i !== null && (e = Yf(i, a), e !== 0 && e !== o.retryLane))
          throw o.retryLane = e, Ya(l, e), ct(i, l, e), _c;
        hf(f) || Xu(), t = Cc(
          l,
          t,
          a
        );
      } else
        hf(f) ? (t.flags |= 192, t.child = l.child, t = null) : (l = o.treeContext, bl = Ot(
          f.nextSibling
        ), wl = t, I = !0, da = null, Nt = !1, l !== null && js(t, l), t = Rc(
          t,
          e.children
        ), t.flags |= 4096);
      return t;
    }
    return n ? (ba(), f = e.fallback, n = t.mode, o = l.child, y = o.sibling, e = Kt(o, {
      mode: "hidden",
      children: e.children
    }), e.subtreeFlags = o.subtreeFlags & 65011712, y !== null ? f = Kt(
      y,
      f
    ) : (f = La(
      f,
      n,
      a,
      null
    ), f.flags |= 2), f.return = t, e.return = t, e.sibling = f, t.child = e, gn(null, e), e = t.child, f = l.child.memoizedState, f === null ? f = Dc(a) : (n = f.cachePool, n !== null ? (o = jl._currentValue, n = n.parent !== o ? { parent: o, pool: o } : n) : n = Gs(), f = {
      baseLanes: f.baseLanes | a,
      cachePool: n
    }), e.memoizedState = f, e.childLanes = Mc(
      l,
      i,
      a
    ), t.memoizedState = Uc, gn(l.child, e)) : (ga(t), a = l.child, l = a.sibling, a = Kt(a, {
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
    var i = Rl.current, f = (i & 2) !== 0;
    if (f ? (i = i & 1 | 2, t.flags |= 128) : i &= 1, O(Rl, i), kl(l, t, e, a), e = I ? nn : 0, !f && l !== null && (l.flags & 128) !== 0)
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
  function Ft(l, t, a) {
    if (l !== null && (t.dependencies = l.dependencies), xa |= t.lanes, (a & t.childLanes) === 0)
      if (l !== null) {
        if (be(
          l,
          t,
          a,
          !1
        ), (a & t.childLanes) === 0)
          return null;
      } else return null;
    if (l !== null && t.child !== l.child)
      throw Error(s(153));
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
  function yh(l, t, a) {
    switch (t.tag) {
      case 3:
        Al(t, t.stateNode.containerInfo), ma(t, jl, l.memoizedState.cache), Ga();
        break;
      case 27:
      case 5:
        ca(t);
        break;
      case 4:
        Al(t, t.stateNode.containerInfo);
        break;
      case 10:
        ma(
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
          return e.dehydrated !== null ? (ga(t), t.flags |= 128, null) : (a & t.child.childLanes) !== 0 ? Po(l, t, a) : (ga(t), l = Ft(
            l,
            t,
            a
          ), l !== null ? l.sibling : null);
        ga(t);
        break;
      case 19:
        var n = (l.flags & 128) !== 0;
        if (e = (a & t.childLanes) !== 0, e || (be(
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
        if (n = t.memoizedState, n !== null && (n.rendering = null, n.tail = null, n.lastEffect = null), O(Rl, Rl.current), e) break;
        return null;
      case 22:
        return t.lanes = 0, Jo(
          l,
          t,
          a,
          t.pendingProps
        );
      case 24:
        ma(t, jl, l.memoizedState.cache);
    }
    return Ft(l, t, a);
  }
  function ar(l, t, a) {
    if (l !== null)
      if (l.memoizedProps !== t.pendingProps)
        ql = !0;
      else {
        if (!Hc(l, a) && (t.flags & 128) === 0)
          return ql = !1, yh(
            l,
            t,
            a
          );
        ql = (l.flags & 131072) !== 0;
      }
    else
      ql = !1, I && (t.flags & 1048576) !== 0 && Cs(t, nn, t.index);
    switch (t.lanes = 0, t.tag) {
      case 16:
        l: {
          var e = t.pendingProps;
          if (l = Za(t.elementType), t.type = l, typeof l == "function")
            Gi(l) ? (e = ka(l, e), t.tag = 1, t = Fo(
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
              if (n === Vl) {
                t.tag = 11, t = Zo(
                  null,
                  t,
                  l,
                  e,
                  a
                );
                break l;
              } else if (n === G) {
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
            throw t = st(l) || l, Error(s(306, t, ""));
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
        ), Fo(
          l,
          t,
          e,
          n,
          a
        );
      case 3:
        l: {
          if (Al(
            t,
            t.stateNode.containerInfo
          ), l === null) throw Error(s(387));
          e = t.pendingProps;
          var u = t.memoizedState;
          n = u.element, tc(l, t), hn(t, e, null, a);
          var i = t.memoizedState;
          if (e = i.cache, ma(t, jl, e), e !== u.cache && Wi(
            t,
            [jl],
            a,
            !0
          ), dn(), e = i.element, u.isDehydrated)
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
                Error(s(424)),
                t
              ), un(n), t = Io(
                l,
                t,
                e,
                a
              );
              break l;
            } else
              for (l = t.stateNode.containerInfo, l.nodeType === 9 ? l = l.body : l = l.nodeName === "HTML" ? l.ownerDocument.body : l, bl = Ot(l.firstChild), wl = t, I = !0, da = null, Nt = !0, a = ws(
                t,
                null,
                e,
                a
              ), t.child = a; a; )
                a.flags = a.flags & -3 | 4096, a = a.sibling;
          else {
            if (Ga(), e === n) {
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
        return Mu(l, t), l === null ? (a = hd(
          t.type,
          null,
          t.pendingProps,
          null
        )) ? t.memoizedState = a : I || (a = t.type, l = t.pendingProps, e = ku(
          J.current
        ).createElement(a), e[Kl] = t, e[tt] = l, Wl(e, a, l), Xl(e), t.stateNode = e) : t.memoizedState = hd(
          t.type,
          l.memoizedProps,
          t.pendingProps,
          l.memoizedState
        ), null;
      case 27:
        return ca(t), l === null && I && (e = t.stateNode = od(
          t.type,
          t.pendingProps,
          J.current
        ), wl = t, Nt = !0, n = bl, _a(t.type) ? (vf = n, bl = Ot(e.firstChild)) : bl = n), kl(
          l,
          t,
          t.pendingProps.children,
          a
        ), Mu(l, t), l === null && (t.flags |= 4194304), t.child;
      case 5:
        return l === null && I && ((n = e = bl) && (e = wh(
          e,
          t.type,
          t.pendingProps,
          Nt
        ), e !== null ? (t.stateNode = e, wl = t, bl = Ot(e.firstChild), Nt = !1, n = !0) : n = !1), n || ha(t)), ca(t), n = t.type, u = t.pendingProps, i = l !== null ? l.memoizedProps : null, e = u.children, of(n, u) ? e = null : i !== null && of(n, i) && (t.flags |= 32), t.memoizedState !== null && (n = fc(
          l,
          t,
          ch,
          null,
          null,
          a
        ), Cn._currentValue = n), Mu(l, t), kl(l, t, e, a), t.child;
      case 6:
        return l === null && I && ((l = a = bl) && (a = Jh(
          a,
          t.pendingProps,
          Nt
        ), a !== null ? (t.stateNode = a, wl = t, bl = null, l = !0) : l = !1), l || ha(t)), null;
      case 13:
        return Po(l, t, a);
      case 4:
        return Al(
          t,
          t.stateNode.containerInfo
        ), e = t.pendingProps, l === null ? t.child = wa(
          t,
          null,
          e,
          a
        ) : kl(l, t, e, a), t.child;
      case 11:
        return Zo(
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
        return e = t.pendingProps, ma(t, t.type, e.value), kl(l, t, e.children, a), t.child;
      case 9:
        return n = t.type._context, e = t.pendingProps.children, Qa(t), n = Jl(n), e = e(n), t.flags |= 1, kl(l, t, e, a), t.child;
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
        return Qa(t), e = Jl(jl), l === null ? (n = Ii(), n === null && (n = gl, u = $i(), n.pooledCache = u, u.refCount++, u !== null && (n.pooledCacheLanes |= a), n = u), t.memoizedState = { parent: e, cache: n }, lc(t), ma(t, jl, n)) : ((l.lanes & a) !== 0 && (tc(l, t), hn(t, null, null, a), dn()), n = l.memoizedState, u = t.memoizedState, n.parent !== e ? (n = { parent: e, cache: e }, t.memoizedState = n, t.lanes === 0 && (t.memoizedState = t.updateQueue.baseState = n), ma(t, jl, e)) : (e = u.cache, ma(t, jl, e), e !== n.cache && Wi(
          t,
          [jl],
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
    throw Error(s(156, t.tag));
  }
  function It(l) {
    l.flags |= 4;
  }
  function qc(l, t, a, e, n) {
    if ((t = (l.mode & 32) !== 0) && (t = !1), t) {
      if (l.flags |= 16777216, (n & 335544128) === n)
        if (l.stateNode.complete) l.flags |= 8192;
        else if (Ur()) l.flags |= 8192;
        else
          throw Ka = yu, Pi;
    } else l.flags &= -16777217;
  }
  function er(l, t) {
    if (t.type !== "stylesheet" || (t.state.loading & 4) !== 0)
      l.flags &= -16777217;
    else if (l.flags |= 16777216, !gd(t))
      if (Ur()) l.flags |= 8192;
      else
        throw Ka = yu, Pi;
  }
  function Cu(l, t) {
    t !== null && (l.flags |= 4), l.flags & 16384 && (t = l.tag !== 22 ? Hf() : 536870912, l.lanes |= t, Me |= t);
  }
  function bn(l, t) {
    if (!I)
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
  function ph(l, t, a) {
    var e = t.pendingProps;
    switch (Zi(t), t.tag) {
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
        return a = t.stateNode, e = null, l !== null && (e = l.memoizedState.cache), t.memoizedState.cache !== e && (t.flags |= 2048), kt(jl), ml(), a.pendingContext && (a.context = a.pendingContext, a.pendingContext = null), (l === null || l.child === null) && (ge(t) ? It(t) : l === null || l.memoizedState.isDehydrated && (t.flags & 256) === 0 || (t.flags |= 1024, wi())), Sl(t), null;
      case 26:
        var n = t.type, u = t.memoizedState;
        return l === null ? (It(t), u !== null ? (Sl(t), er(t, u)) : (Sl(t), qc(
          t,
          n,
          null,
          e,
          a
        ))) : u ? u !== l.memoizedState ? (It(t), Sl(t), er(t, u)) : (Sl(t), t.flags &= -16777217) : (l = l.memoizedProps, l !== e && It(t), Sl(t), qc(
          t,
          n,
          l,
          e,
          a
        )), null;
      case 27:
        if (Ia(t), a = J.current, n = t.type, l !== null && t.stateNode != null)
          l.memoizedProps !== e && It(t);
        else {
          if (!e) {
            if (t.stateNode === null)
              throw Error(s(166));
            return Sl(t), null;
          }
          l = D.current, ge(t) ? Hs(t) : (l = od(n, e, a), t.stateNode = l, It(t));
        }
        return Sl(t), null;
      case 5:
        if (Ia(t), n = t.type, l !== null && t.stateNode != null)
          l.memoizedProps !== e && It(t);
        else {
          if (!e) {
            if (t.stateNode === null)
              throw Error(s(166));
            return Sl(t), null;
          }
          if (u = D.current, ge(t))
            Hs(t);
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
            u[Kl] = t, u[tt] = e;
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
            l: switch (Wl(u, n, e), n) {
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
        return Sl(t), qc(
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
            throw Error(s(166));
          if (l = J.current, ge(t)) {
            if (l = t.stateNode, a = t.memoizedProps, e = null, n = wl, n !== null)
              switch (n.tag) {
                case 27:
                case 5:
                  e = n.memoizedProps;
              }
            l[Kl] = t, l = !!(l.nodeValue === a || e !== null && e.suppressHydrationWarning === !0 || Pr(l.nodeValue, a)), l || ha(t, !0);
          } else
            l = ku(l).createTextNode(
              e
            ), l[Kl] = t, t.stateNode = l;
        }
        return Sl(t), null;
      case 31:
        if (a = t.memoizedState, l === null || l.memoizedState !== null) {
          if (e = ge(t), a !== null) {
            if (l === null) {
              if (!e) throw Error(s(318));
              if (l = t.memoizedState, l = l !== null ? l.dehydrated : null, !l) throw Error(s(557));
              l[Kl] = t;
            } else
              Ga(), (t.flags & 128) === 0 && (t.memoizedState = null), t.flags |= 4;
            Sl(t), l = !1;
          } else
            a = wi(), l !== null && l.memoizedState !== null && (l.memoizedState.hydrationErrors = a), l = !0;
          if (!l)
            return t.flags & 256 ? (vt(t), t) : (vt(t), null);
          if ((t.flags & 128) !== 0)
            throw Error(s(558));
        }
        return Sl(t), null;
      case 13:
        if (e = t.memoizedState, l === null || l.memoizedState !== null && l.memoizedState.dehydrated !== null) {
          if (n = ge(t), e !== null && e.dehydrated !== null) {
            if (l === null) {
              if (!n) throw Error(s(318));
              if (n = t.memoizedState, n = n !== null ? n.dehydrated : null, !n) throw Error(s(317));
              n[Kl] = t;
            } else
              Ga(), (t.flags & 128) === 0 && (t.memoizedState = null), t.flags |= 4;
            Sl(t), n = !1;
          } else
            n = wi(), l !== null && l.memoizedState !== null && (l.memoizedState.hydrationErrors = n), n = !0;
          if (!n)
            return t.flags & 256 ? (vt(t), t) : (vt(t), null);
        }
        return vt(t), (t.flags & 128) !== 0 ? (t.lanes = a, t) : (a = e !== null, l = l !== null && l.memoizedState !== null, a && (e = t.child, n = null, e.alternate !== null && e.alternate.memoizedState !== null && e.alternate.memoizedState.cachePool !== null && (n = e.alternate.memoizedState.cachePool.pool), u = null, e.memoizedState !== null && e.memoizedState.cachePool !== null && (u = e.memoizedState.cachePool.pool), u !== n && (e.flags |= 2048)), a !== l && a && (t.child.flags |= 8192), Cu(t, t.updateQueue), Sl(t), null);
      case 4:
        return ml(), l === null && nf(t.stateNode.containerInfo), Sl(t), null;
      case 10:
        return kt(t.type), Sl(t), null;
      case 19:
        if (z(Rl), e = t.memoizedState, e === null) return Sl(t), null;
        if (n = (t.flags & 128) !== 0, u = e.rendering, u === null)
          if (n) bn(e, !1);
          else {
            if (Dl !== 0 || l !== null && (l.flags & 128) !== 0)
              for (l = t.child; l !== null; ) {
                if (u = Su(l), u !== null) {
                  for (t.flags |= 128, bn(e, !1), l = u.updateQueue, t.updateQueue = l, Cu(t, l), t.subtreeFlags = 0, l = a, a = t.child; a !== null; )
                    Ds(a, l), a = a.sibling;
                  return O(
                    Rl,
                    Rl.current & 1 | 2
                  ), I && wt(t, e.treeForkCount), t.child;
                }
                l = l.sibling;
              }
            e.tail !== null && Zl() > Yu && (t.flags |= 128, n = !0, bn(e, !1), t.lanes = 4194304);
          }
        else {
          if (!n)
            if (l = Su(u), l !== null) {
              if (t.flags |= 128, n = !0, l = l.updateQueue, t.updateQueue = l, Cu(t, l), bn(e, !0), e.tail === null && e.tailMode === "hidden" && !u.alternate && !I)
                return Sl(t), null;
            } else
              2 * Zl() - e.renderingStartTime > Yu && a !== 536870912 && (t.flags |= 128, n = !0, bn(e, !1), t.lanes = 4194304);
          e.isBackwards ? (u.sibling = t.child, t.child = u) : (l = e.last, l !== null ? l.sibling = u : t.child = u, e.last = u);
        }
        return e.tail !== null ? (l = e.tail, e.rendering = l, e.tail = l.sibling, e.renderingStartTime = Zl(), l.sibling = null, a = Rl.current, O(
          Rl,
          n ? a & 1 | 2 : a & 1
        ), I && wt(t, e.treeForkCount), l) : (Sl(t), null);
      case 22:
      case 23:
        return vt(t), uc(), e = t.memoizedState !== null, l !== null ? l.memoizedState !== null !== e && (t.flags |= 8192) : e && (t.flags |= 8192), e ? (a & 536870912) !== 0 && (t.flags & 128) === 0 && (Sl(t), t.subtreeFlags & 6 && (t.flags |= 8192)) : Sl(t), a = t.updateQueue, a !== null && Cu(t, a.retryQueue), a = null, l !== null && l.memoizedState !== null && l.memoizedState.cachePool !== null && (a = l.memoizedState.cachePool.pool), e = null, t.memoizedState !== null && t.memoizedState.cachePool !== null && (e = t.memoizedState.cachePool.pool), e !== a && (t.flags |= 2048), l !== null && z(Va), null;
      case 24:
        return a = null, l !== null && (a = l.memoizedState.cache), t.memoizedState.cache !== a && (t.flags |= 2048), kt(jl), Sl(t), null;
      case 25:
        return null;
      case 30:
        return null;
    }
    throw Error(s(156, t.tag));
  }
  function gh(l, t) {
    switch (Zi(t), t.tag) {
      case 1:
        return l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 3:
        return kt(jl), ml(), l = t.flags, (l & 65536) !== 0 && (l & 128) === 0 ? (t.flags = l & -65537 | 128, t) : null;
      case 26:
      case 27:
      case 5:
        return Ia(t), null;
      case 31:
        if (t.memoizedState !== null) {
          if (vt(t), t.alternate === null)
            throw Error(s(340));
          Ga();
        }
        return l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 13:
        if (vt(t), l = t.memoizedState, l !== null && l.dehydrated !== null) {
          if (t.alternate === null)
            throw Error(s(340));
          Ga();
        }
        return l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 19:
        return z(Rl), null;
      case 4:
        return ml(), null;
      case 10:
        return kt(t.type), null;
      case 22:
      case 23:
        return vt(t), uc(), l !== null && z(Va), l = t.flags, l & 65536 ? (t.flags = l & -65537 | 128, t) : null;
      case 24:
        return kt(jl), null;
      case 25:
        return null;
      default:
        return null;
    }
  }
  function nr(l, t) {
    switch (Zi(t), t.tag) {
      case 3:
        kt(jl), ml();
        break;
      case 26:
      case 27:
      case 5:
        Ia(t);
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
        z(Rl);
        break;
      case 10:
        kt(t.type);
        break;
      case 22:
      case 23:
        vt(t), uc(), l !== null && z(Va);
        break;
      case 24:
        kt(jl);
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
    } catch (f) {
      rl(t, t.return, f);
    }
  }
  function Sa(l, t, a) {
    try {
      var e = t.updateQueue, n = e !== null ? e.lastEffect : null;
      if (n !== null) {
        var u = n.next;
        e = u;
        do {
          if ((e.tag & l) === l) {
            var i = e.inst, f = i.destroy;
            if (f !== void 0) {
              i.destroy = void 0, n = t;
              var o = a, y = f;
              try {
                y();
              } catch (x) {
                rl(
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
    a.props = ka(
      l.type,
      l.memoizedProps
    ), a.state = l.memoizedState;
    try {
      a.componentWillUnmount();
    } catch (e) {
      rl(l, t, e);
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
      rl(l, t, n);
    }
  }
  function Bt(l, t) {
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
  function Bc(l, t, a) {
    try {
      var e = l.stateNode;
      Gh(e, l.type, a, t), e[tt] = t;
    } catch (n) {
      rl(l, l.return, n);
    }
  }
  function fr(l) {
    return l.tag === 5 || l.tag === 3 || l.tag === 26 || l.tag === 27 && _a(l.type) || l.tag === 4;
  }
  function Yc(l) {
    l: for (; ; ) {
      for (; l.sibling === null; ) {
        if (l.return === null || fr(l.return)) return null;
        l = l.return;
      }
      for (l.sibling.return = l.return, l = l.sibling; l.tag !== 5 && l.tag !== 6 && l.tag !== 18; ) {
        if (l.tag === 27 && _a(l.type) || l.flags & 2 || l.child === null || l.tag === 4) continue l;
        l.child.return = l, l = l.child;
      }
      if (!(l.flags & 2)) return l.stateNode;
    }
  }
  function Lc(l, t, a) {
    var e = l.tag;
    if (e === 5 || e === 6)
      l = l.stateNode, t ? (a.nodeType === 9 ? a.body : a.nodeName === "HTML" ? a.ownerDocument.body : a).insertBefore(l, t) : (t = a.nodeType === 9 ? a.body : a.nodeName === "HTML" ? a.ownerDocument.body : a, t.appendChild(l), a = a._reactRootContainer, a != null || t.onclick !== null || (t.onclick = Vt));
    else if (e !== 4 && (e === 27 && _a(l.type) && (a = l.stateNode, t = null), l = l.child, l !== null))
      for (Lc(l, t, a), l = l.sibling; l !== null; )
        Lc(l, t, a), l = l.sibling;
  }
  function ju(l, t, a) {
    var e = l.tag;
    if (e === 5 || e === 6)
      l = l.stateNode, t ? a.insertBefore(l, t) : a.appendChild(l);
    else if (e !== 4 && (e === 27 && _a(l.type) && (a = l.stateNode), l = l.child, l !== null))
      for (ju(l, t, a), l = l.sibling; l !== null; )
        ju(l, t, a), l = l.sibling;
  }
  function sr(l) {
    var t = l.stateNode, a = l.memoizedProps;
    try {
      for (var e = l.type, n = t.attributes; n.length; )
        t.removeAttributeNode(n[0]);
      Wl(t, e, a), t[Kl] = l, t[tt] = a;
    } catch (u) {
      rl(l, l.return, u);
    }
  }
  var Pt = !1, Bl = !1, Gc = !1, or = typeof WeakSet == "function" ? WeakSet : Set, Ql = null;
  function bh(l, t) {
    if (l = l.containerInfo, ff = ti, l = Es(l), Ci(l)) {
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
            var i = 0, f = -1, o = -1, y = 0, x = 0, N = l, g = null;
            t: for (; ; ) {
              for (var S; N !== a || n !== 0 && N.nodeType !== 3 || (f = i + n), N !== u || e !== 0 && N.nodeType !== 3 || (o = i + e), N.nodeType === 3 && (i += N.nodeValue.length), (S = N.firstChild) !== null; )
                g = N, N = S;
              for (; ; ) {
                if (N === l) break t;
                if (g === a && ++y === n && (f = i), g === u && ++x === e && (o = i), (S = N.nextSibling) !== null) break;
                N = g, g = N.parentNode;
              }
              N = S;
            }
            a = f === -1 || o === -1 ? null : { start: f, end: o };
          } else a = null;
        }
      a = a || { start: 0, end: 0 };
    } else a = null;
    for (sf = { focusedElem: l, selectionRange: a }, ti = !1, Ql = t; Ql !== null; )
      if (t = Ql, l = t.child, (t.subtreeFlags & 1028) !== 0 && l !== null)
        l.return = t, Ql = l;
      else
        for (; Ql !== null; ) {
          switch (t = Ql, u = t.alternate, l = t.flags, t.tag) {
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
              if ((l & 1024) !== 0) throw Error(s(163));
          }
          if (l = t.sibling, l !== null) {
            l.return = t.return, Ql = l;
            break;
          }
          Ql = t.return;
        }
  }
  function rr(l, t, a) {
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
              rl(a, a.return, i);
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
              rl(
                a,
                a.return,
                i
              );
            }
          }
        e & 64 && ur(a), e & 512 && En(a, a.return);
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
        ta(l, a), t === null && e & 4 && cr(a), e & 512 && En(a, a.return);
        break;
      case 12:
        ta(l, a);
        break;
      case 31:
        ta(l, a), e & 4 && mr(l, a);
        break;
      case 13:
        ta(l, a), e & 4 && vr(l, a), e & 64 && (l = a.memoizedState, l !== null && (l = l.dehydrated, l !== null && (a = Oh.bind(
          null,
          a
        ), kh(l, a))));
        break;
      case 22:
        if (e = a.memoizedState !== null || Pt, !e) {
          t = t !== null && t.memoizedState !== null || Bl, n = Pt;
          var u = Bl;
          Pt = e, (Bl = t) && !u ? aa(
            l,
            a,
            (a.subtreeFlags & 8772) !== 0
          ) : ta(l, a), Pt = n, Bl = u;
        }
        break;
      case 30:
        break;
      default:
        ta(l, a);
    }
  }
  function dr(l) {
    var t = l.alternate;
    t !== null && (l.alternate = null, dr(t)), l.child = null, l.deletions = null, l.sibling = null, l.tag === 5 && (t = l.stateNode, t !== null && yi(t)), l.stateNode = null, l.return = null, l.dependencies = null, l.memoizedProps = null, l.memoizedState = null, l.pendingProps = null, l.stateNode = null, l.updateQueue = null;
  }
  var Tl = null, et = !1;
  function la(l, t, a) {
    for (a = a.child; a !== null; )
      hr(l, t, a), a = a.sibling;
  }
  function hr(l, t, a) {
    if (ot && typeof ot.onCommitFiberUnmount == "function")
      try {
        ot.onCommitFiberUnmount(Ze, a);
      } catch {
      }
    switch (a.tag) {
      case 26:
        Bl || Bt(a, t), la(
          l,
          t,
          a
        ), a.memoizedState ? a.memoizedState.count-- : a.stateNode && (a = a.stateNode, a.parentNode.removeChild(a));
        break;
      case 27:
        Bl || Bt(a, t);
        var e = Tl, n = et;
        _a(a.type) && (Tl = a.stateNode, et = !1), la(
          l,
          t,
          a
        ), Dn(a.stateNode), Tl = e, et = n;
        break;
      case 5:
        Bl || Bt(a, t);
      case 6:
        if (e = Tl, n = et, Tl = null, la(
          l,
          t,
          a
        ), Tl = e, et = n, Tl !== null)
          if (et)
            try {
              (Tl.nodeType === 9 ? Tl.body : Tl.nodeName === "HTML" ? Tl.ownerDocument.body : Tl).removeChild(a.stateNode);
            } catch (u) {
              rl(
                a,
                t,
                u
              );
            }
          else
            try {
              Tl.removeChild(a.stateNode);
            } catch (u) {
              rl(
                a,
                t,
                u
              );
            }
        break;
      case 18:
        Tl !== null && (et ? (l = Tl, ud(
          l.nodeType === 9 ? l.body : l.nodeName === "HTML" ? l.ownerDocument.body : l,
          a.stateNode
        ), Le(l)) : ud(Tl, a.stateNode));
        break;
      case 4:
        e = Tl, n = et, Tl = a.stateNode.containerInfo, et = !0, la(
          l,
          t,
          a
        ), Tl = e, et = n;
        break;
      case 0:
      case 11:
      case 14:
      case 15:
        Sa(2, a, t), Bl || Sa(4, a, t), la(
          l,
          t,
          a
        );
        break;
      case 1:
        Bl || (Bt(a, t), e = a.stateNode, typeof e.componentWillUnmount == "function" && ir(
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
        Bl = (e = Bl) || a.memoizedState !== null, la(
          l,
          t,
          a
        ), Bl = e;
        break;
      default:
        la(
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
        Le(l);
      } catch (a) {
        rl(t, t.return, a);
      }
    }
  }
  function vr(l, t) {
    if (t.memoizedState === null && (l = t.alternate, l !== null && (l = l.memoizedState, l !== null && (l = l.dehydrated, l !== null))))
      try {
        Le(l);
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
        throw Error(s(435, l.tag));
    }
  }
  function Hu(l, t) {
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
        var n = a[e], u = l, i = t, f = i;
        l: for (; f !== null; ) {
          switch (f.tag) {
            case 27:
              if (_a(f.type)) {
                Tl = f.stateNode, et = !1;
                break l;
              }
              break;
            case 5:
              Tl = f.stateNode, et = !1;
              break l;
            case 3:
            case 4:
              Tl = f.stateNode.containerInfo, et = !0;
              break l;
          }
          f = f.return;
        }
        if (Tl === null) throw Error(s(160));
        hr(u, i, n), Tl = null, et = !1, u = n.alternate, u !== null && (u.return = null), n.return = null;
      }
    if (t.subtreeFlags & 13886)
      for (t = t.child; t !== null; )
        yr(t, l), t = t.sibling;
  }
  var Rt = null;
  function yr(l, t) {
    var a = l.alternate, e = l.flags;
    switch (l.tag) {
      case 0:
      case 11:
      case 14:
      case 15:
        nt(t, l), ut(l), e & 4 && (Sa(3, l, l.return), Sn(3, l), Sa(5, l, l.return));
        break;
      case 1:
        nt(t, l), ut(l), e & 512 && (Bl || a === null || Bt(a, a.return)), e & 64 && Pt && (l = l.updateQueue, l !== null && (e = l.callbacks, e !== null && (a = l.shared.hiddenCallbacks, l.shared.hiddenCallbacks = a === null ? e : a.concat(e))));
        break;
      case 26:
        var n = Rt;
        if (nt(t, l), ut(l), e & 512 && (Bl || a === null || Bt(a, a.return)), e & 4) {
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
                      )), Wl(u, e, a), u[Kl] = l, Xl(u), e = u;
                      break l;
                    case "link":
                      var i = yd(
                        "link",
                        "href",
                        n
                      ).get(e + (a.href || ""));
                      if (i) {
                        for (var f = 0; f < i.length; f++)
                          if (u = i[f], u.getAttribute("href") === (a.href == null || a.href === "" ? null : a.href) && u.getAttribute("rel") === (a.rel == null ? null : a.rel) && u.getAttribute("title") === (a.title == null ? null : a.title) && u.getAttribute("crossorigin") === (a.crossOrigin == null ? null : a.crossOrigin)) {
                            i.splice(f, 1);
                            break t;
                          }
                      }
                      u = n.createElement(e), Wl(u, e, a), n.head.appendChild(u);
                      break;
                    case "meta":
                      if (i = yd(
                        "meta",
                        "content",
                        n
                      ).get(e + (a.content || ""))) {
                        for (f = 0; f < i.length; f++)
                          if (u = i[f], u.getAttribute("content") === (a.content == null ? null : "" + a.content) && u.getAttribute("name") === (a.name == null ? null : a.name) && u.getAttribute("property") === (a.property == null ? null : a.property) && u.getAttribute("http-equiv") === (a.httpEquiv == null ? null : a.httpEquiv) && u.getAttribute("charset") === (a.charSet == null ? null : a.charSet)) {
                            i.splice(f, 1);
                            break t;
                          }
                      }
                      u = n.createElement(e), Wl(u, e, a), n.head.appendChild(u);
                      break;
                    default:
                      throw Error(s(468, e));
                  }
                  u[Kl] = l, Xl(u), e = u;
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
            )) : e === null && l.stateNode !== null && Bc(
              l,
              l.memoizedProps,
              a.memoizedProps
            );
        }
        break;
      case 27:
        nt(t, l), ut(l), e & 512 && (Bl || a === null || Bt(a, a.return)), a !== null && e & 4 && Bc(
          l,
          l.memoizedProps,
          a.memoizedProps
        );
        break;
      case 5:
        if (nt(t, l), ut(l), e & 512 && (Bl || a === null || Bt(a, a.return)), l.flags & 32) {
          n = l.stateNode;
          try {
            fe(n, "");
          } catch (M) {
            rl(l, l.return, M);
          }
        }
        e & 4 && l.stateNode != null && (n = l.memoizedProps, Bc(
          l,
          n,
          a !== null ? a.memoizedProps : n
        )), e & 1024 && (Gc = !0);
        break;
      case 6:
        if (nt(t, l), ut(l), e & 4) {
          if (l.stateNode === null)
            throw Error(s(162));
          e = l.memoizedProps, a = l.stateNode;
          try {
            a.nodeValue = e;
          } catch (M) {
            rl(l, l.return, M);
          }
        }
        break;
      case 3:
        if (Fu = null, n = Rt, Rt = Wu(t.containerInfo), nt(t, l), Rt = n, ut(l), e & 4 && a !== null && a.memoizedState.isDehydrated)
          try {
            Le(t.containerInfo);
          } catch (M) {
            rl(l, l.return, M);
          }
        Gc && (Gc = !1, pr(l));
        break;
      case 4:
        e = Rt, Rt = Wu(
          l.stateNode.containerInfo
        ), nt(t, l), ut(l), Rt = e;
        break;
      case 12:
        nt(t, l), ut(l);
        break;
      case 31:
        nt(t, l), ut(l), e & 4 && (e = l.updateQueue, e !== null && (l.updateQueue = null, Hu(l, e)));
        break;
      case 13:
        nt(t, l), ut(l), l.child.flags & 8192 && l.memoizedState !== null != (a !== null && a.memoizedState !== null) && (Bu = Zl()), e & 4 && (e = l.updateQueue, e !== null && (l.updateQueue = null, Hu(l, e)));
        break;
      case 22:
        n = l.memoizedState !== null;
        var o = a !== null && a.memoizedState !== null, y = Pt, x = Bl;
        if (Pt = y || n, Bl = x || o, nt(t, l), Bl = x, Pt = y, ut(l), e & 8192)
          l: for (t = l.stateNode, t._visibility = n ? t._visibility & -2 : t._visibility | 1, n && (a === null || o || Pt || Bl || Wa(l)), a = null, t = l; ; ) {
            if (t.tag === 5 || t.tag === 26) {
              if (a === null) {
                o = a = t;
                try {
                  if (u = o.stateNode, n)
                    i = u.style, typeof i.setProperty == "function" ? i.setProperty("display", "none", "important") : i.display = "none";
                  else {
                    f = o.stateNode;
                    var N = o.memoizedProps.style, g = N != null && N.hasOwnProperty("display") ? N.display : null;
                    f.style.display = g == null || typeof g == "boolean" ? "" : ("" + g).trim();
                  }
                } catch (M) {
                  rl(o, o.return, M);
                }
              }
            } else if (t.tag === 6) {
              if (a === null) {
                o = t;
                try {
                  o.stateNode.nodeValue = n ? "" : o.memoizedProps;
                } catch (M) {
                  rl(o, o.return, M);
                }
              }
            } else if (t.tag === 18) {
              if (a === null) {
                o = t;
                try {
                  var S = o.stateNode;
                  n ? id(S, !0) : id(o.stateNode, !1);
                } catch (M) {
                  rl(o, o.return, M);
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
        nt(t, l), ut(l), e & 4 && (e = l.updateQueue, e !== null && (l.updateQueue = null, Hu(l, e)));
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
        if (a == null) throw Error(s(160));
        switch (a.tag) {
          case 27:
            var n = a.stateNode, u = Yc(l);
            ju(l, u, n);
            break;
          case 5:
            var i = a.stateNode;
            a.flags & 32 && (fe(i, ""), a.flags &= -33);
            var f = Yc(l);
            ju(l, f, i);
            break;
          case 3:
          case 4:
            var o = a.stateNode.containerInfo, y = Yc(l);
            Lc(
              l,
              y,
              o
            );
            break;
          default:
            throw Error(s(161));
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
  function ta(l, t) {
    if (t.subtreeFlags & 8772)
      for (t = t.child; t !== null; )
        rr(l, t.alternate, t), t = t.sibling;
  }
  function Wa(l) {
    for (l = l.child; l !== null; ) {
      var t = l;
      switch (t.tag) {
        case 0:
        case 11:
        case 14:
        case 15:
          Sa(4, t, t.return), Wa(t);
          break;
        case 1:
          Bt(t, t.return);
          var a = t.stateNode;
          typeof a.componentWillUnmount == "function" && ir(
            t,
            t.return,
            a
          ), Wa(t);
          break;
        case 27:
          Dn(t.stateNode);
        case 26:
        case 5:
          Bt(t, t.return), Wa(t);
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
            } catch (y) {
              rl(e, e.return, y);
            }
          if (e = u, n = e.updateQueue, n !== null) {
            var f = e.stateNode;
            try {
              var o = n.shared.hiddenCallbacks;
              if (o !== null)
                for (n.shared.hiddenCallbacks = null, n = 0; n < o.length; n++)
                  Js(o[n], f);
            } catch (y) {
              rl(e, e.return, y);
            }
          }
          a && i & 64 && ur(u), En(u, u.return);
          break;
        case 27:
          sr(u);
        case 26:
        case 5:
          aa(
            n,
            u,
            a
          ), a && e === null && i & 4 && cr(u), En(u, u.return);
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
          ), a && i & 4 && mr(n, u);
          break;
        case 13:
          aa(
            n,
            u,
            a
          ), a && i & 4 && vr(n, u);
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
  function Ct(l, t, a, e) {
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
        Ct(
          l,
          t,
          a,
          e
        ), n & 2048 && Sn(9, t);
        break;
      case 1:
        Ct(
          l,
          t,
          a,
          e
        );
        break;
      case 3:
        Ct(
          l,
          t,
          a,
          e
        ), n & 2048 && (l = null, t.alternate !== null && (l = t.alternate.memoizedState.cache), t = t.memoizedState.cache, t !== l && (t.refCount++, l != null && cn(l)));
        break;
      case 12:
        if (n & 2048) {
          Ct(
            l,
            t,
            a,
            e
          ), l = t.stateNode;
          try {
            var u = t.memoizedProps, i = u.id, f = u.onPostCommit;
            typeof f == "function" && f(
              i,
              t.alternate === null ? "mount" : "update",
              l.passiveEffectDuration,
              -0
            );
          } catch (o) {
            rl(t, t.return, o);
          }
        } else
          Ct(
            l,
            t,
            a,
            e
          );
        break;
      case 31:
        Ct(
          l,
          t,
          a,
          e
        );
        break;
      case 13:
        Ct(
          l,
          t,
          a,
          e
        );
        break;
      case 23:
        break;
      case 22:
        u = t.stateNode, i = t.alternate, t.memoizedState !== null ? u._visibility & 2 ? Ct(
          l,
          t,
          a,
          e
        ) : xn(l, t) : u._visibility & 2 ? Ct(
          l,
          t,
          a,
          e
        ) : (u._visibility |= 2, Oe(
          l,
          t,
          a,
          e,
          (t.subtreeFlags & 10256) !== 0 || !1
        )), n & 2048 && Xc(i, t);
        break;
      case 24:
        Ct(
          l,
          t,
          a,
          e
        ), n & 2048 && Qc(t.alternate, t);
        break;
      default:
        Ct(
          l,
          t,
          a,
          e
        );
    }
  }
  function Oe(l, t, a, e, n) {
    for (n = n && ((t.subtreeFlags & 10256) !== 0 || !1), t = t.child; t !== null; ) {
      var u = l, i = t, f = a, o = e, y = i.flags;
      switch (i.tag) {
        case 0:
        case 11:
        case 15:
          Oe(
            u,
            i,
            f,
            o,
            n
          ), Sn(8, i);
          break;
        case 23:
          break;
        case 22:
          var x = i.stateNode;
          i.memoizedState !== null ? x._visibility & 2 ? Oe(
            u,
            i,
            f,
            o,
            n
          ) : xn(
            u,
            i
          ) : (x._visibility |= 2, Oe(
            u,
            i,
            f,
            o,
            n
          )), n && y & 2048 && Xc(
            i.alternate,
            i
          );
          break;
        case 24:
          Oe(
            u,
            i,
            f,
            o,
            n
          ), n && y & 2048 && Qc(i.alternate, i);
          break;
        default:
          Oe(
            u,
            i,
            f,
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
  function Ue(l, t, a) {
    if (l.subtreeFlags & An)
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
        Ue(
          l,
          t,
          a
        ), l.flags & An && l.memoizedState !== null && im(
          a,
          Rt,
          l.memoizedState,
          l.memoizedProps
        );
        break;
      case 5:
        Ue(
          l,
          t,
          a
        );
        break;
      case 3:
      case 4:
        var e = Rt;
        Rt = Wu(l.stateNode.containerInfo), Ue(
          l,
          t,
          a
        ), Rt = e;
        break;
      case 22:
        l.memoizedState === null && (e = l.alternate, e !== null && e.memoizedState !== null ? (e = An, An = 16777216, Ue(
          l,
          t,
          a
        ), An = e) : Ue(
          l,
          t,
          a
        ));
        break;
      default:
        Ue(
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
  function Tn(l) {
    var t = l.deletions;
    if ((l.flags & 16) !== 0) {
      if (t !== null)
        for (var a = 0; a < t.length; a++) {
          var e = t[a];
          Ql = e, xr(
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
        Tn(l), l.flags & 2048 && Sa(9, l, l.return);
        break;
      case 3:
        Tn(l);
        break;
      case 12:
        Tn(l);
        break;
      case 22:
        var t = l.stateNode;
        l.memoizedState !== null && t._visibility & 2 && (l.return === null || l.return.tag !== 13) ? (t._visibility &= -3, qu(l)) : Tn(l);
        break;
      default:
        Tn(l);
    }
  }
  function qu(l) {
    var t = l.deletions;
    if ((l.flags & 16) !== 0) {
      if (t !== null)
        for (var a = 0; a < t.length; a++) {
          var e = t[a];
          Ql = e, xr(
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
          Sa(8, t, t.return), qu(t);
          break;
        case 22:
          a = t.stateNode, a._visibility & 2 && (a._visibility &= -3, qu(t));
          break;
        default:
          qu(t);
      }
      l = l.sibling;
    }
  }
  function xr(l, t) {
    for (; Ql !== null; ) {
      var a = Ql;
      switch (a.tag) {
        case 0:
        case 11:
        case 15:
          Sa(8, a, t);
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
      if (e = a.child, e !== null) e.return = a, Ql = e;
      else
        l: for (a = l; Ql !== null; ) {
          e = Ql;
          var n = e.sibling, u = e.return;
          if (dr(e), e === a) {
            Ql = null;
            break l;
          }
          if (n !== null) {
            n.return = u, Ql = n;
            break l;
          }
          Ql = u;
        }
    }
  }
  var Eh = {
    getCacheForType: function(l) {
      var t = Jl(jl), a = t.data.get(l);
      return a === void 0 && (a = l(), t.data.set(l, a)), a;
    },
    cacheSignal: function() {
      return Jl(jl).controller.signal;
    }
  }, xh = typeof WeakMap == "function" ? WeakMap : Map, il = 0, gl = null, k = null, $ = 0, ol = 0, yt = null, Ea = !1, De = !1, Vc = !1, ea = 0, Dl = 0, xa = 0, $a = 0, Zc = 0, pt = 0, Me = 0, zn = null, it = null, Kc = !1, Bu = 0, Ar = 0, Yu = 1 / 0, Lu = null, Aa = null, Gl = 0, Ta = null, Re = null, na = 0, wc = 0, Jc = null, Tr = null, Nn = 0, kc = null;
  function gt() {
    return (il & 2) !== 0 && $ !== 0 ? $ & -$ : b.T !== null ? lf() : Lf();
  }
  function zr() {
    if (pt === 0)
      if (($ & 536870912) === 0 || I) {
        var l = Jn;
        Jn <<= 1, (Jn & 3932160) === 0 && (Jn = 262144), pt = l;
      } else pt = 536870912;
    return l = mt.current, l !== null && (l.flags |= 32), pt;
  }
  function ct(l, t, a) {
    (l === gl && (ol === 2 || ol === 9) || l.cancelPendingCommit !== null) && (Ce(l, 0), za(
      l,
      $,
      pt,
      !1
    )), we(l, a), ((il & 2) === 0 || l !== gl) && (l === gl && ((il & 2) === 0 && ($a |= a), Dl === 4 && za(
      l,
      $,
      pt,
      !1
    )), Yt(l));
  }
  function Nr(l, t, a) {
    if ((il & 6) !== 0) throw Error(s(327));
    var e = !a && (t & 127) === 0 && (t & l.expiredLanes) === 0 || Ke(l, t), n = e ? zh(l, t) : $c(l, t, !0), u = e;
    do {
      if (n === 0) {
        De && !e && za(l, t, 0, !1);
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
              var f = l;
              n = zn;
              var o = f.current.memoizedState.isDehydrated;
              if (o && (Ce(f, i).flags |= 256), i = $c(
                f,
                i,
                !1
              ), i !== 2) {
                if (Vc && !o) {
                  f.errorRecoveryDisabledLanes |= u, $a |= u, n = 4;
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
          Ce(l, 0), za(l, t, 0, !0);
          break;
        }
        l: {
          switch (e = l, u = n, u) {
            case 0:
            case 1:
              throw Error(s(345));
            case 4:
              if ((t & 4194048) !== t) break;
            case 6:
              za(
                e,
                t,
                pt,
                !Ea
              );
              break l;
            case 2:
              it = null;
              break;
            case 3:
            case 5:
              break;
            default:
              throw Error(s(329));
          }
          if ((t & 62914560) === t && (n = Bu + 300 - Zl(), 10 < n)) {
            if (za(
              e,
              t,
              pt,
              !Ea
            ), Wn(e, 0, !0) !== 0) break l;
            na = t, e.timeoutHandle = ed(
              _r.bind(
                null,
                e,
                a,
                it,
                Lu,
                Kc,
                t,
                pt,
                $a,
                Me,
                Ea,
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
            Lu,
            Kc,
            t,
            pt,
            $a,
            Me,
            Ea,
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
  function _r(l, t, a, e, n, u, i, f, o, y, x, N, g, S) {
    if (l.timeoutHandle = -1, N = t.subtreeFlags, N & 8192 || (N & 16785408) === 16785408) {
      N = {
        stylesheets: null,
        count: 0,
        imgCount: 0,
        imgBytes: 0,
        suspenseyImages: [],
        waitingForImages: !0,
        waitingForViewTransition: !1,
        unsuspend: Vt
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
        na = u, l.cancelPendingCommit = M(
          Hr.bind(
            null,
            l,
            t,
            u,
            a,
            e,
            n,
            i,
            f,
            o,
            x,
            N,
            null,
            g,
            S
          )
        ), za(l, u, i, !y);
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
      f,
      o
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
  function za(l, t, a, e) {
    t &= ~Zc, t &= ~$a, l.suspendedLanes |= t, l.pingedLanes &= ~t, e && (l.warmLanes |= t), e = l.expirationTimes;
    for (var n = t; 0 < n; ) {
      var u = 31 - rt(n), i = 1 << u;
      e[u] = -1, n &= ~i;
    }
    a !== 0 && qf(l, a, t);
  }
  function Gu() {
    return (il & 6) === 0 ? (_n(0), !1) : !0;
  }
  function Wc() {
    if (k !== null) {
      if (ol === 0)
        var l = k.return;
      else
        l = k, Jt = Xa = null, rc(l), Ae = null, sn = 0, l = k;
      for (; l !== null; )
        nr(l.alternate, l), l = l.return;
      k = null;
    }
  }
  function Ce(l, t) {
    var a = l.timeoutHandle;
    a !== -1 && (l.timeoutHandle = -1, Vh(a)), a = l.cancelPendingCommit, a !== null && (l.cancelPendingCommit = null, a()), na = 0, Wc(), gl = l, k = a = Kt(l.current, null), $ = t, ol = 0, yt = null, Ea = !1, De = Ke(l, t), Vc = !1, Me = pt = Zc = $a = xa = Dl = 0, it = zn = null, Kc = !1, (t & 8) !== 0 && (t |= t & 32);
    var e = l.entangledLanes;
    if (e !== 0)
      for (l = l.entanglements, e &= t; 0 < e; ) {
        var n = 31 - rt(e), u = 1 << n;
        t |= l[n], e &= ~u;
      }
    return ea = t, cu(), a;
  }
  function Or(l, t) {
    K = null, b.H = pn, t === xe || t === vu ? (t = Vs(), ol = 3) : t === Pi ? (t = Vs(), ol = 4) : ol = t === _c ? 8 : t !== null && typeof t == "object" && typeof t.then == "function" ? 6 : 1, yt = t, k === null && (Dl = 1, Uu(
      l,
      At(t, l.current)
    ));
  }
  function Ur() {
    var l = mt.current;
    return l === null ? !0 : ($ & 4194048) === $ ? _t === null : ($ & 62914560) === $ || ($ & 536870912) !== 0 ? l === _t : !1;
  }
  function Dr() {
    var l = b.H;
    return b.H = pn, l === null ? pn : l;
  }
  function Mr() {
    var l = b.A;
    return b.A = Eh, l;
  }
  function Xu() {
    Dl = 4, Ea || ($ & 4194048) !== $ && mt.current !== null || (De = !0), (xa & 134217727) === 0 && ($a & 134217727) === 0 || gl === null || za(
      gl,
      $,
      pt,
      !1
    );
  }
  function $c(l, t, a) {
    var e = il;
    il |= 2;
    var n = Dr(), u = Mr();
    (gl !== l || $ !== t) && (Lu = null, Ce(l, t)), t = !1;
    var i = Dl;
    l: do
      try {
        if (ol !== 0 && k !== null) {
          var f = k, o = yt;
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
              if (ol = 0, yt = null, je(l, f, o, y), a && De) {
                i = 0;
                break l;
              }
              break;
            default:
              y = ol, ol = 0, yt = null, je(l, f, o, y);
          }
        }
        Th(), i = Dl;
        break;
      } catch (x) {
        Or(l, x);
      }
    while (!0);
    return t && l.shellSuspendCounter++, Jt = Xa = null, il = e, b.H = n, b.A = u, k === null && (gl = null, $ = 0, cu()), i;
  }
  function Th() {
    for (; k !== null; ) Rr(k);
  }
  function zh(l, t) {
    var a = il;
    il |= 2;
    var e = Dr(), n = Mr();
    gl !== l || $ !== t ? (Lu = null, Yu = Zl() + 500, Ce(l, t)) : De = Ke(
      l,
      t
    );
    l: do
      try {
        if (ol !== 0 && k !== null) {
          t = k;
          var u = yt;
          t: switch (ol) {
            case 1:
              ol = 0, yt = null, je(l, t, u, 1);
              break;
            case 2:
            case 9:
              if (Xs(u)) {
                ol = 0, yt = null, Cr(t);
                break;
              }
              t = function() {
                ol !== 2 && ol !== 9 || gl !== l || (ol = 7), Yt(l);
              }, u.then(t, t);
              break l;
            case 3:
              ol = 7;
              break l;
            case 4:
              ol = 5;
              break l;
            case 7:
              Xs(u) ? (ol = 0, yt = null, Cr(t)) : (ol = 0, yt = null, je(l, t, u, 7));
              break;
            case 5:
              var i = null;
              switch (k.tag) {
                case 26:
                  i = k.memoizedState;
                case 5:
                case 27:
                  var f = k;
                  if (i ? gd(i) : f.stateNode.complete) {
                    ol = 0, yt = null;
                    var o = f.sibling;
                    if (o !== null) k = o;
                    else {
                      var y = f.return;
                      y !== null ? (k = y, Qu(y)) : k = null;
                    }
                    break t;
                  }
              }
              ol = 0, yt = null, je(l, t, u, 5);
              break;
            case 6:
              ol = 0, yt = null, je(l, t, u, 6);
              break;
            case 8:
              Wc(), Dl = 6;
              break l;
            default:
              throw Error(s(462));
          }
        }
        Nh();
        break;
      } catch (x) {
        Or(l, x);
      }
    while (!0);
    return Jt = Xa = null, b.H = e, b.A = n, il = a, k !== null ? 0 : (gl = null, $ = 0, cu(), Dl);
  }
  function Nh() {
    for (; k !== null && !Qe(); )
      Rr(k);
  }
  function Rr(l) {
    var t = ar(l.alternate, l, ea);
    l.memoizedProps = l.pendingProps, t === null ? Qu(l) : k = t;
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
          $
        );
        break;
      case 11:
        t = $o(
          a,
          t,
          t.pendingProps,
          t.type.render,
          t.ref,
          $
        );
        break;
      case 5:
        rc(t);
      default:
        nr(a, t), t = k = Ds(t, ea), t = ar(a, t, ea);
    }
    l.memoizedProps = l.pendingProps, t === null ? Qu(l) : k = t;
  }
  function je(l, t, a, e) {
    Jt = Xa = null, rc(t), Ae = null, sn = 0;
    var n = t.return;
    try {
      if (mh(
        l,
        n,
        t,
        a,
        $
      )) {
        Dl = 1, Uu(
          l,
          At(a, l.current)
        ), k = null;
        return;
      }
    } catch (u) {
      if (n !== null) throw k = n, u;
      Dl = 1, Uu(
        l,
        At(a, l.current)
      ), k = null;
      return;
    }
    t.flags & 32768 ? (I || e === 1 ? l = !0 : De || ($ & 536870912) !== 0 ? l = !1 : (Ea = l = !0, (e === 2 || e === 9 || e === 3 || e === 6) && (e = mt.current, e !== null && e.tag === 13 && (e.flags |= 16384))), jr(t, l)) : Qu(t);
  }
  function Qu(l) {
    var t = l;
    do {
      if ((t.flags & 32768) !== 0) {
        jr(
          t,
          Ea
        );
        return;
      }
      l = t.return;
      var a = ph(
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
    Dl === 0 && (Dl = 5);
  }
  function jr(l, t) {
    do {
      var a = gh(l.alternate, l);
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
    Dl = 6, k = null;
  }
  function Hr(l, t, a, e, n, u, i, f, o) {
    l.cancelPendingCommit = null;
    do
      Vu();
    while (Gl !== 0);
    if ((il & 6) !== 0) throw Error(s(327));
    if (t !== null) {
      if (t === l.current) throw Error(s(177));
      if (u = t.lanes | t.childLanes, u |= Yi, u0(
        l,
        a,
        u,
        i,
        f,
        o
      ), l === gl && (k = gl = null, $ = 0), Re = t, Ta = l, na = a, wc = u, Jc = n, Tr = e, (t.subtreeFlags & 10256) !== 0 || (t.flags & 10256) !== 0 ? (l.callbackNode = null, l.callbackPriority = 0, Dh(Kn, function() {
        return Gr(), null;
      })) : (l.callbackNode = null, l.callbackPriority = 0), e = (t.flags & 13878) !== 0, (t.subtreeFlags & 13878) !== 0 || e) {
        e = b.T, b.T = null, n = _.p, _.p = 2, i = il, il |= 4;
        try {
          bh(l, t, a);
        } finally {
          il = i, _.p = n, b.T = e;
        }
      }
      Gl = 1, qr(), Br(), Yr();
    }
  }
  function qr() {
    if (Gl === 1) {
      Gl = 0;
      var l = Ta, t = Re, a = (t.flags & 13878) !== 0;
      if ((t.subtreeFlags & 13878) !== 0 || a) {
        a = b.T, b.T = null;
        var e = _.p;
        _.p = 2;
        var n = il;
        il |= 4;
        try {
          yr(t, l);
          var u = sf, i = Es(l.containerInfo), f = u.focusedElem, o = u.selectionRange;
          if (i !== f && f && f.ownerDocument && Ss(
            f.ownerDocument.documentElement,
            f
          )) {
            if (o !== null && Ci(f)) {
              var y = o.start, x = o.end;
              if (x === void 0 && (x = y), "selectionStart" in f)
                f.selectionStart = y, f.selectionEnd = Math.min(
                  x,
                  f.value.length
                );
              else {
                var N = f.ownerDocument || document, g = N && N.defaultView || window;
                if (g.getSelection) {
                  var S = g.getSelection(), M = f.textContent.length, Y = Math.min(o.start, M), pl = o.end === void 0 ? Y : Math.min(o.end, M);
                  !S.extend && Y > pl && (i = pl, pl = Y, Y = i);
                  var m = bs(
                    f,
                    Y
                  ), r = bs(
                    f,
                    pl
                  );
                  if (m && r && (S.rangeCount !== 1 || S.anchorNode !== m.node || S.anchorOffset !== m.offset || S.focusNode !== r.node || S.focusOffset !== r.offset)) {
                    var v = N.createRange();
                    v.setStart(m.node, m.offset), S.removeAllRanges(), Y > pl ? (S.addRange(v), S.extend(r.node, r.offset)) : (v.setEnd(r.node, r.offset), S.addRange(v));
                  }
                }
              }
            }
            for (N = [], S = f; S = S.parentNode; )
              S.nodeType === 1 && N.push({
                element: S,
                left: S.scrollLeft,
                top: S.scrollTop
              });
            for (typeof f.focus == "function" && f.focus(), f = 0; f < N.length; f++) {
              var A = N[f];
              A.element.scrollLeft = A.left, A.element.scrollTop = A.top;
            }
          }
          ti = !!ff, sf = ff = null;
        } finally {
          il = n, _.p = e, b.T = a;
        }
      }
      l.current = t, Gl = 2;
    }
  }
  function Br() {
    if (Gl === 2) {
      Gl = 0;
      var l = Ta, t = Re, a = (t.flags & 8772) !== 0;
      if ((t.subtreeFlags & 8772) !== 0 || a) {
        a = b.T, b.T = null;
        var e = _.p;
        _.p = 2;
        var n = il;
        il |= 4;
        try {
          rr(l, t.alternate, t);
        } finally {
          il = n, _.p = e, b.T = a;
        }
      }
      Gl = 3;
    }
  }
  function Yr() {
    if (Gl === 4 || Gl === 3) {
      Gl = 0, X();
      var l = Ta, t = Re, a = na, e = Tr;
      (t.subtreeFlags & 10256) !== 0 || (t.flags & 10256) !== 0 ? Gl = 5 : (Gl = 0, Re = Ta = null, Lr(l, l.pendingLanes));
      var n = l.pendingLanes;
      if (n === 0 && (Aa = null), mi(a), t = t.stateNode, ot && typeof ot.onCommitFiberRoot == "function")
        try {
          ot.onCommitFiberRoot(
            Ze,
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
            var f = e[i];
            u(f.value, {
              componentStack: f.stack
            });
          }
        } finally {
          b.T = t, _.p = n;
        }
      }
      (na & 3) !== 0 && Vu(), Yt(l), n = l.pendingLanes, (a & 261930) !== 0 && (n & 42) !== 0 ? l === kc ? Nn++ : (Nn = 0, kc = l) : Nn = 0, _n(0);
    }
  }
  function Lr(l, t) {
    (l.pooledCacheLanes &= t) === 0 && (t = l.pooledCache, t != null && (l.pooledCache = null, cn(t)));
  }
  function Vu() {
    return qr(), Br(), Yr(), Gr();
  }
  function Gr() {
    if (Gl !== 5) return !1;
    var l = Ta, t = wc;
    wc = 0;
    var a = mi(na), e = b.T, n = _.p;
    try {
      _.p = 32 > a ? 32 : a, b.T = null, a = Jc, Jc = null;
      var u = Ta, i = na;
      if (Gl = 0, Re = Ta = null, na = 0, (il & 6) !== 0) throw Error(s(331));
      var f = il;
      if (il |= 4, Er(u.current), gr(
        u,
        u.current,
        i,
        a
      ), il = f, _n(0, !1), ot && typeof ot.onPostCommitFiberRoot == "function")
        try {
          ot.onPostCommitFiberRoot(Ze, u);
        } catch {
        }
      return !0;
    } finally {
      _.p = n, b.T = e, Lr(l, t);
    }
  }
  function Xr(l, t, a) {
    t = At(a, t), t = Nc(l.stateNode, t, 2), l = pa(l, t, 2), l !== null && (we(l, 2), Yt(l));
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
          if (typeof t.type.getDerivedStateFromError == "function" || typeof e.componentDidCatch == "function" && (Aa === null || !Aa.has(e))) {
            l = At(a, l), a = Qo(2), e = pa(t, a, 2), e !== null && (Vo(
              a,
              e,
              t,
              l
            ), we(e, 2), Yt(e));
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
    n.has(a) || (Vc = !0, n.add(a), l = _h.bind(null, l, t, a), t.then(l, l));
  }
  function _h(l, t, a) {
    var e = l.pingCache;
    e !== null && e.delete(t), l.pingedLanes |= l.suspendedLanes & a, l.warmLanes &= ~a, gl === l && ($ & a) === a && (Dl === 4 || Dl === 3 && ($ & 62914560) === $ && 300 > Zl() - Bu ? (il & 2) === 0 && Ce(l, 0) : Zc |= a, Me === $ && (Me = 0)), Yt(l);
  }
  function Qr(l, t) {
    t === 0 && (t = Hf()), l = Ya(l, t), l !== null && (we(l, t), Yt(l));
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
        throw Error(s(314));
    }
    e !== null && e.delete(t), Qr(l, a);
  }
  function Dh(l, t) {
    return Xt(l, t);
  }
  var Zu = null, He = null, Ic = !1, Ku = !1, Pc = !1, Na = 0;
  function Yt(l) {
    l !== He && l.next === null && (He === null ? Zu = He = l : He = He.next = l), Ku = !0, Ic || (Ic = !0, Rh());
  }
  function _n(l, t) {
    if (!Pc && Ku) {
      Pc = !0;
      do
        for (var a = !1, e = Zu; e !== null; ) {
          if (l !== 0) {
            var n = e.pendingLanes;
            if (n === 0) var u = 0;
            else {
              var i = e.suspendedLanes, f = e.pingedLanes;
              u = (1 << 31 - rt(42 | l) + 1) - 1, u &= n & ~(i & ~f), u = u & 201326741 ? u & 201326741 | 1 : u ? u | 2 : 0;
            }
            u !== 0 && (a = !0, wr(e, u));
          } else
            u = $, u = Wn(
              e,
              e === gl ? u : 0,
              e.cancelPendingCommit !== null || e.timeoutHandle !== -1
            ), (u & 3) === 0 || Ke(e, u) || (a = !0, wr(e, u));
          e = e.next;
        }
      while (a);
      Pc = !1;
    }
  }
  function Mh() {
    Vr();
  }
  function Vr() {
    Ku = Ic = !1;
    var l = 0;
    Na !== 0 && Qh() && (l = Na);
    for (var t = Zl(), a = null, e = Zu; e !== null; ) {
      var n = e.next, u = Zr(e, t);
      u === 0 ? (e.next = null, a === null ? Zu = n : a.next = n, n === null && (He = a)) : (a = e, (l !== 0 || (u & 3) !== 0) && (Ku = !0)), e = n;
    }
    Gl !== 0 && Gl !== 5 || _n(l), Na !== 0 && (Na = 0);
  }
  function Zr(l, t) {
    for (var a = l.suspendedLanes, e = l.pingedLanes, n = l.expirationTimes, u = l.pendingLanes & -62914561; 0 < u; ) {
      var i = 31 - rt(u), f = 1 << i, o = n[i];
      o === -1 ? ((f & a) === 0 || (f & e) !== 0) && (n[i] = n0(f, t)) : o <= t && (l.expiredLanes |= f), u &= ~f;
    }
    if (t = gl, a = $, a = Wn(
      l,
      l === t ? a : 0,
      l.cancelPendingCommit !== null || l.timeoutHandle !== -1
    ), e = l.callbackNode, a === 0 || l === t && (ol === 2 || ol === 9) || l.cancelPendingCommit !== null)
      return e !== null && e !== null && Xe(e), l.callbackNode = null, l.callbackPriority = 0;
    if ((a & 3) === 0 || Ke(l, a)) {
      if (t = a & -a, t === l.callbackPriority) return t;
      switch (e !== null && Xe(e), mi(a)) {
        case 2:
        case 8:
          a = Zn;
          break;
        case 32:
          a = Kn;
          break;
        case 268435456:
          a = jf;
          break;
        default:
          a = Kn;
      }
      return e = Kr.bind(null, l), a = Xt(a, e), l.callbackPriority = t, l.callbackNode = a, t;
    }
    return e !== null && e !== null && Xe(e), l.callbackPriority = 2, l.callbackNode = null, 2;
  }
  function Kr(l, t) {
    if (Gl !== 0 && Gl !== 5)
      return l.callbackNode = null, l.callbackPriority = 0, null;
    var a = l.callbackNode;
    if (Vu() && l.callbackNode !== a)
      return null;
    var e = $;
    return e = Wn(
      l,
      l === gl ? e : 0,
      l.cancelPendingCommit !== null || l.timeoutHandle !== -1
    ), e === 0 ? null : (Nr(l, e, t), Zr(l, Zl()), l.callbackNode != null && l.callbackNode === a ? Kr.bind(null, l) : null);
  }
  function wr(l, t) {
    if (Vu()) return null;
    Nr(l, t, !0);
  }
  function Rh() {
    Zh(function() {
      (il & 6) !== 0 ? Xt(
        Ve,
        Mh
      ) : Vr();
    });
  }
  function lf() {
    if (Na === 0) {
      var l = Se;
      l === 0 && (l = wn, wn <<= 1, (wn & 261888) === 0 && (wn = 256)), Na = l;
    }
    return Na;
  }
  function Jr(l) {
    return l == null || typeof l == "symbol" || typeof l == "boolean" ? null : typeof l == "function" ? l : Pn("" + l);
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
      var f = new eu(
        "action",
        "action",
        null,
        e,
        n
      );
      l.push({
        event: f,
        listeners: [
          {
            instance: null,
            listener: function() {
              if (e.defaultPrevented) {
                if (Na !== 0) {
                  var o = i ? kr(n, i) : new FormData(n);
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
                typeof u == "function" && (f.preventDefault(), o = i ? kr(n, i) : new FormData(n), Sc(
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
    var af = Bi[tf], jh = af.toLowerCase(), Hh = af[0].toUpperCase() + af.slice(1);
    Mt(
      jh,
      "on" + Hh
    );
  }
  Mt(Ts, "onAnimationEnd"), Mt(zs, "onAnimationIteration"), Mt(Ns, "onAnimationStart"), Mt("dblclick", "onDoubleClick"), Mt("focusin", "onFocus"), Mt("focusout", "onBlur"), Mt(F0, "onTransitionRun"), Mt(I0, "onTransitionStart"), Mt(P0, "onTransitionCancel"), Mt(_s, "onTransitionEnd"), ie("onMouseEnter", ["mouseout", "mouseover"]), ie("onMouseLeave", ["mouseout", "mouseover"]), ie("onPointerEnter", ["pointerout", "pointerover"]), ie("onPointerLeave", ["pointerout", "pointerover"]), ja(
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
  ), qh = new Set(
    "beforetoggle cancel close invalid load scroll scrollend toggle".split(" ").concat(On)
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
            var f = e[i], o = f.instance, y = f.currentTarget;
            if (f = f.listener, o !== u && n.isPropagationStopped())
              break l;
            u = f, n.currentTarget = y;
            try {
              u(n);
            } catch (x) {
              iu(x);
            }
            n.currentTarget = null, u = o;
          }
        else
          for (i = 0; i < e.length; i++) {
            if (f = e[i], o = f.instance, y = f.currentTarget, f = f.listener, o !== u && n.isPropagationStopped())
              break l;
            u = f, n.currentTarget = y;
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
  function W(l, t) {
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
  var wu = "_reactListening" + Math.random().toString(36).slice(2);
  function nf(l) {
    if (!l[wu]) {
      l[wu] = !0, Qf.forEach(function(a) {
        a !== "selectionchange" && (qh.has(a) || ef(a, !1, l), ef(a, !0, l));
      });
      var t = l.nodeType === 9 ? l : l.ownerDocument;
      t === null || t[wu] || (t[wu] = !0, ef("selectionchange", !1, t));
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
          var f = e.stateNode.containerInfo;
          if (f === n) break;
          if (i === 4)
            for (i = e.return; i !== null; ) {
              var o = i.tag;
              if ((o === 3 || o === 4) && i.stateNode.containerInfo === n)
                return;
              i = i.return;
            }
          for (; f !== null; ) {
            if (i = ee(f), i === null) return;
            if (o = i.tag, o === 5 || o === 6 || o === 26 || o === 27) {
              e = u = i;
              continue l;
            }
            f = f.parentNode;
          }
        }
        e = e.return;
      }
    ls(function() {
      var y = u, x = xi(a), N = [];
      l: {
        var g = Os.get(l);
        if (g !== void 0) {
          var S = eu, M = l;
          switch (l) {
            case "keypress":
              if (tu(a) === 0) break l;
            case "keydown":
            case "keyup":
              S = U0;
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
              S = es;
              break;
            case "drag":
            case "dragend":
            case "dragenter":
            case "dragexit":
            case "dragleave":
            case "dragover":
            case "dragstart":
            case "drop":
              S = p0;
              break;
            case "touchcancel":
            case "touchend":
            case "touchmove":
            case "touchstart":
              S = R0;
              break;
            case Ts:
            case zs:
            case Ns:
              S = S0;
              break;
            case _s:
              S = j0;
              break;
            case "scroll":
            case "scrollend":
              S = v0;
              break;
            case "wheel":
              S = q0;
              break;
            case "copy":
            case "cut":
            case "paste":
              S = x0;
              break;
            case "gotpointercapture":
            case "lostpointercapture":
            case "pointercancel":
            case "pointerdown":
            case "pointermove":
            case "pointerout":
            case "pointerover":
            case "pointerup":
              S = us;
              break;
            case "toggle":
            case "beforetoggle":
              S = Y0;
          }
          var Y = (t & 4) !== 0, pl = !Y && (l === "scroll" || l === "scrollend"), m = Y ? g !== null ? g + "Capture" : null : g;
          Y = [];
          for (var r = y, v; r !== null; ) {
            var A = r;
            if (v = A.stateNode, A = A.tag, A !== 5 && A !== 26 && A !== 27 || v === null || m === null || (A = We(r, m), A != null && Y.push(
              Un(r, A, v)
            )), pl) break;
            r = r.return;
          }
          0 < Y.length && (g = new S(
            g,
            M,
            null,
            a,
            x
          ), N.push({ event: g, listeners: Y }));
        }
      }
      if ((t & 7) === 0) {
        l: {
          if (g = l === "mouseover" || l === "pointerover", S = l === "mouseout" || l === "pointerout", g && a !== Ei && (M = a.relatedTarget || a.fromElement) && (ee(M) || M[ae]))
            break l;
          if ((S || g) && (g = x.window === x ? x : (g = x.ownerDocument) ? g.defaultView || g.parentWindow : window, S ? (M = a.relatedTarget || a.toElement, S = y, M = M ? ee(M) : null, M !== null && (pl = j(M), Y = M.tag, M !== pl || Y !== 5 && Y !== 27 && Y !== 6) && (M = null)) : (S = null, M = y), S !== M)) {
            if (Y = es, A = "onMouseLeave", m = "onMouseEnter", r = "mouse", (l === "pointerout" || l === "pointerover") && (Y = us, A = "onPointerLeave", m = "onPointerEnter", r = "pointer"), pl = S == null ? g : ke(S), v = M == null ? g : ke(M), g = new Y(
              A,
              r + "leave",
              S,
              a,
              x
            ), g.target = pl, g.relatedTarget = v, A = null, ee(x) === y && (Y = new Y(
              m,
              r + "enter",
              M,
              a,
              x
            ), Y.target = v, Y.relatedTarget = pl, A = Y), pl = A, S && M)
              t: {
                for (Y = Bh, m = S, r = M, v = 0, A = m; A; A = Y(A))
                  v++;
                A = 0;
                for (var B = r; B; B = Y(B))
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
            S !== null && Fr(
              N,
              g,
              S,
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
          if (g = y ? ke(y) : window, S = g.nodeName && g.nodeName.toLowerCase(), S === "select" || S === "input" && g.type === "file")
            var al = hs;
          else if (rs(g))
            if (ms)
              al = k0;
            else {
              al = w0;
              var C = K0;
            }
          else
            S = g.nodeName, !S || S.toLowerCase() !== "input" || g.type !== "checkbox" && g.type !== "radio" ? y && Si(y.elementType) && (al = hs) : al = J0;
          if (al && (al = al(l, y))) {
            ds(
              N,
              al,
              a,
              x
            );
            break l;
          }
          C && C(l, g, y), l === "focusout" && y && g.type === "number" && y.memoizedProps.value != null && bi(g, "number", g.value);
        }
        switch (C = y ? ke(y) : window, l) {
          case "focusin":
            (rs(C) || C.contentEditable === "true") && (de = C, ji = y, en = null);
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
            Hi = !1, xs(N, a, x);
            break;
          case "selectionchange":
            if ($0) break;
          case "keydown":
          case "keyup":
            xs(N, a, x);
        }
        var w;
        if (Di)
          l: {
            switch (l) {
              case "compositionstart":
                var F = "onCompositionStart";
                break l;
              case "compositionend":
                F = "onCompositionEnd";
                break l;
              case "compositionupdate":
                F = "onCompositionUpdate";
                break l;
            }
            F = void 0;
          }
        else
          re ? ss(l, a) && (F = "onCompositionEnd") : l === "keydown" && a.keyCode === 229 && (F = "onCompositionStart");
        F && (is && a.locale !== "ko" && (re || F !== "onCompositionStart" ? F === "onCompositionEnd" && re && (w = ts()) : (oa = x, zi = "value" in oa ? oa.value : oa.textContent, re = !0)), C = Ju(y, F), 0 < C.length && (F = new ns(
          F,
          l,
          null,
          a,
          x
        ), N.push({ event: F, listeners: C }), w ? F.data = w : (w = os(a), w !== null && (F.data = w)))), (w = G0 ? X0(l, a) : Q0(l, a)) && (F = Ju(y, "onBeforeInput"), 0 < F.length && (C = new ns(
          "onBeforeInput",
          "beforeinput",
          null,
          a,
          x
        ), N.push({
          event: C,
          listeners: F
        }), C.data = w)), Ch(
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
  function Bh(l) {
    if (l === null) return null;
    do
      l = l.return;
    while (l && l.tag !== 5 && l.tag !== 27);
    return l || null;
  }
  function Fr(l, t, a, e, n) {
    for (var u = t._reactName, i = []; a !== null && a !== e; ) {
      var f = a, o = f.alternate, y = f.stateNode;
      if (f = f.tag, o !== null && o === e) break;
      f !== 5 && f !== 26 && f !== 27 || y === null || (o = y, n ? (y = We(a, u), y != null && i.unshift(
        Un(a, y, o)
      )) : n || (y = We(a, u), y != null && i.push(
        Un(a, y, o)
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
        typeof e == "string" ? t === "body" || t === "textarea" && e === "" || fe(l, e) : (typeof e == "number" || typeof e == "bigint") && t !== "body" && fe(l, "" + e);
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
        If(l, e, u);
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
        e != null && (l.onclick = Vt);
        break;
      case "onScroll":
        e != null && W("scroll", l);
        break;
      case "onScrollEnd":
        e != null && W("scrollend", l);
        break;
      case "dangerouslySetInnerHTML":
        if (e != null) {
          if (typeof e != "object" || !("__html" in e))
            throw Error(s(61));
          if (a = e.__html, a != null) {
            if (n.children != null) throw Error(s(60));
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
        W("beforetoggle", l), W("toggle", l), $n(l, "popover", e);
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
        $n(l, "is", e);
        break;
      case "innerText":
      case "textContent":
        break;
      default:
        (!(2 < a.length) || a[0] !== "o" && a[0] !== "O" || a[1] !== "n" && a[1] !== "N") && (a = h0.get(a) || a, $n(l, a, e));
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
            throw Error(s(61));
          if (a = e.__html, a != null) {
            if (n.children != null) throw Error(s(60));
            l.innerHTML = a;
          }
        }
        break;
      case "children":
        typeof e == "string" ? fe(l, e) : (typeof e == "number" || typeof e == "bigint") && fe(l, "" + e);
        break;
      case "onScroll":
        e != null && W("scroll", l);
        break;
      case "onScrollEnd":
        e != null && W("scrollend", l);
        break;
      case "onClick":
        e != null && (l.onclick = Vt);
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
            if (a[0] === "o" && a[1] === "n" && (n = a.endsWith("Capture"), t = a.slice(2, n ? a.length - 7 : void 0), u = l[tt] || null, u = u != null ? u[a] : null, typeof u == "function" && l.removeEventListener(t, u, n), typeof e == "function")) {
              typeof u != "function" && u !== null && (a in l ? l[a] = null : l.hasAttribute(a) && l.removeAttribute(a)), l.addEventListener(t, e, n);
              break l;
            }
            a in l ? l[a] = e : e === !0 ? l.setAttribute(a, "") : $n(l, a, e);
          }
    }
  }
  function Wl(l, t, a) {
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
        W("error", l), W("load", l);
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
                  throw Error(s(137, t));
                default:
                  yl(l, t, u, i, a, null);
              }
          }
        n && yl(l, t, "srcSet", a.srcSet, a, null), e && yl(l, t, "src", a.src, a, null);
        return;
      case "input":
        W("invalid", l);
        var f = u = i = n = null, o = null, y = null;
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
                  y = x;
                  break;
                case "value":
                  u = x;
                  break;
                case "defaultValue":
                  f = x;
                  break;
                case "children":
                case "dangerouslySetInnerHTML":
                  if (x != null)
                    throw Error(s(137, t));
                  break;
                default:
                  yl(l, t, e, x, a, null);
              }
          }
        kf(
          l,
          u,
          f,
          o,
          y,
          i,
          n,
          !1
        );
        return;
      case "select":
        W("invalid", l), e = i = u = null;
        for (n in a)
          if (a.hasOwnProperty(n) && (f = a[n], f != null))
            switch (n) {
              case "value":
                u = f;
                break;
              case "defaultValue":
                i = f;
                break;
              case "multiple":
                e = f;
              default:
                yl(l, t, n, f, a, null);
            }
        t = u, a = i, l.multiple = !!e, t != null ? ce(l, !!e, t, !1) : a != null && ce(l, !!e, a, !0);
        return;
      case "textarea":
        W("invalid", l), u = n = e = null;
        for (i in a)
          if (a.hasOwnProperty(i) && (f = a[i], f != null))
            switch (i) {
              case "value":
                e = f;
                break;
              case "defaultValue":
                n = f;
                break;
              case "children":
                u = f;
                break;
              case "dangerouslySetInnerHTML":
                if (f != null) throw Error(s(91));
                break;
              default:
                yl(l, t, i, f, a, null);
            }
        $f(l, e, n, u);
        return;
      case "option":
        for (o in a)
          a.hasOwnProperty(o) && (e = a[o], e != null) && (o === "selected" ? l.selected = e && typeof e != "function" && typeof e != "symbol" : yl(l, t, o, e, a, null));
        return;
      case "dialog":
        W("beforetoggle", l), W("toggle", l), W("cancel", l), W("close", l);
        break;
      case "iframe":
      case "object":
        W("load", l);
        break;
      case "video":
      case "audio":
        for (e = 0; e < On.length; e++)
          W(On[e], l);
        break;
      case "image":
        W("error", l), W("load", l);
        break;
      case "details":
        W("toggle", l);
        break;
      case "embed":
      case "source":
      case "link":
        W("error", l), W("load", l);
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
                throw Error(s(137, t));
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
    for (f in a)
      a.hasOwnProperty(f) && (e = a[f], e != null && yl(l, t, f, e, a, null));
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
        var n = null, u = null, i = null, f = null, o = null, y = null, x = null;
        for (S in a) {
          var N = a[S];
          if (a.hasOwnProperty(S) && N != null)
            switch (S) {
              case "checked":
                break;
              case "value":
                break;
              case "defaultValue":
                o = N;
              default:
                e.hasOwnProperty(S) || yl(l, t, S, null, e, N);
            }
        }
        for (var g in e) {
          var S = e[g];
          if (N = a[g], e.hasOwnProperty(g) && (S != null || N != null))
            switch (g) {
              case "type":
                u = S;
                break;
              case "name":
                n = S;
                break;
              case "checked":
                y = S;
                break;
              case "defaultChecked":
                x = S;
                break;
              case "value":
                i = S;
                break;
              case "defaultValue":
                f = S;
                break;
              case "children":
              case "dangerouslySetInnerHTML":
                if (S != null)
                  throw Error(s(137, t));
                break;
              default:
                S !== N && yl(
                  l,
                  t,
                  g,
                  S,
                  e,
                  N
                );
            }
        }
        gi(
          l,
          i,
          f,
          o,
          y,
          x,
          u,
          n
        );
        return;
      case "select":
        S = i = f = g = null;
        for (u in a)
          if (o = a[u], a.hasOwnProperty(u) && o != null)
            switch (u) {
              case "value":
                break;
              case "multiple":
                S = o;
              default:
                e.hasOwnProperty(u) || yl(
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
                f = u;
                break;
              case "multiple":
                i = u;
              default:
                u !== o && yl(
                  l,
                  t,
                  n,
                  u,
                  e,
                  o
                );
            }
        t = f, a = i, e = S, g != null ? ce(l, !!a, g, !1) : !!e != !!a && (t != null ? ce(l, !!a, t, !0) : ce(l, !!a, a ? [] : "", !1));
        return;
      case "textarea":
        S = g = null;
        for (f in a)
          if (n = a[f], a.hasOwnProperty(f) && n != null && !e.hasOwnProperty(f))
            switch (f) {
              case "value":
                break;
              case "children":
                break;
              default:
                yl(l, t, f, null, e, n);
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
                if (n != null) throw Error(s(91));
                break;
              default:
                n !== u && yl(l, t, i, n, e, u);
            }
        Wf(l, g, S);
        return;
      case "option":
        for (var M in a)
          g = a[M], a.hasOwnProperty(M) && g != null && !e.hasOwnProperty(M) && (M === "selected" ? l.selected = !1 : yl(
            l,
            t,
            M,
            null,
            e,
            g
          ));
        for (o in e)
          g = e[o], S = a[o], e.hasOwnProperty(o) && g !== S && (g != null || S != null) && (o === "selected" ? l.selected = g && typeof g != "function" && typeof g != "symbol" : yl(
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
        for (var Y in a)
          g = a[Y], a.hasOwnProperty(Y) && g != null && !e.hasOwnProperty(Y) && yl(l, t, Y, null, e, g);
        for (y in e)
          if (g = e[y], S = a[y], e.hasOwnProperty(y) && g !== S && (g != null || S != null))
            switch (y) {
              case "children":
              case "dangerouslySetInnerHTML":
                if (g != null)
                  throw Error(s(137, t));
                break;
              default:
                yl(
                  l,
                  t,
                  y,
                  g,
                  e,
                  S
                );
            }
        return;
      default:
        if (Si(t)) {
          for (var pl in a)
            g = a[pl], a.hasOwnProperty(pl) && g !== void 0 && !e.hasOwnProperty(pl) && cf(
              l,
              t,
              pl,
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
      g = a[m], a.hasOwnProperty(m) && g != null && !e.hasOwnProperty(m) && yl(l, t, m, null, e, g);
    for (N in e)
      g = e[N], S = a[N], !e.hasOwnProperty(N) || g === S || g == null && S == null || yl(l, t, N, g, e, S);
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
        var n = a[e], u = n.transferSize, i = n.initiatorType, f = n.duration;
        if (u && f && ld(i)) {
          for (i = 0, f = n.responseEnd, e += 1; e < a.length; e++) {
            var o = a[e], y = o.startTime;
            if (y > f) break;
            var x = o.transferSize, N = o.initiatorType;
            x && ld(N) && (o = o.responseEnd, i += x * (o < f ? 1 : (f - y) / (o - y)));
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
  var ed = typeof setTimeout == "function" ? setTimeout : void 0, Vh = typeof clearTimeout == "function" ? clearTimeout : void 0, nd = typeof Promise == "function" ? Promise : void 0, Zh = typeof queueMicrotask == "function" ? queueMicrotask : typeof nd < "u" ? function(l) {
    return nd.resolve(null).then(l).catch(Kh);
  } : ed;
  function Kh(l) {
    setTimeout(function() {
      throw l;
    });
  }
  function _a(l) {
    return l === "head";
  }
  function ud(l, t) {
    var a = t, e = 0;
    do {
      var n = a.nextSibling;
      if (l.removeChild(a), n && n.nodeType === 8)
        if (a = n.data, a === "/$" || a === "/&") {
          if (e === 0) {
            l.removeChild(n), Le(t);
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
            var i = u.nextSibling, f = u.nodeName;
            u[Je] || f === "SCRIPT" || f === "STYLE" || f === "LINK" && u.rel.toLowerCase() === "stylesheet" || a.removeChild(u), u = i;
          }
        } else
          a === "body" && Dn(l.ownerDocument.body);
      a = n;
    } while (a);
    Le(t);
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
    switch (t = ku(a), l) {
      case "html":
        if (l = t.documentElement, !l) throw Error(s(452));
        return l;
      case "head":
        if (l = t.head, !l) throw Error(s(453));
        return l;
      case "body":
        if (l = t.body, !l) throw Error(s(454));
        return l;
      default:
        throw Error(s(451));
    }
  }
  function Dn(l) {
    for (var t = l.attributes; t.length; )
      l.removeAttributeNode(t[0]);
    yi(l);
  }
  var Ut = /* @__PURE__ */ new Map(), rd = /* @__PURE__ */ new Set();
  function Wu(l) {
    return typeof l.getRootNode == "function" ? l.getRootNode() : l.nodeType === 9 ? l : l.ownerDocument;
  }
  var ua = _.d;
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
    var l = ua.f(), t = Gu();
    return l || t;
  }
  function $h(l) {
    var t = ne(l);
    t !== null && t.tag === 5 && t.type === "form" ? Oo(t) : ua.r(l);
  }
  var qe = typeof document > "u" ? null : document;
  function dd(l, t, a) {
    var e = qe;
    if (e && typeof t == "string" && t) {
      var n = Et(t);
      n = 'link[rel="' + l + '"][href="' + n + '"]', typeof a == "string" && (n += '[crossorigin="' + a + '"]'), rd.has(n) || (rd.add(n), l = { rel: l, crossOrigin: a, href: t }, e.querySelector(n) === null && (t = e.createElement("link"), Wl(t, "link", l), Xl(t), e.head.appendChild(t)));
    }
  }
  function Fh(l) {
    ua.D(l), dd("dns-prefetch", l, null);
  }
  function Ih(l, t) {
    ua.C(l, t), dd("preconnect", l, t);
  }
  function Ph(l, t, a) {
    ua.L(l, t, a);
    var e = qe;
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
          u = Ye(l);
      }
      Ut.has(u) || (l = H(
        {
          rel: "preload",
          href: t === "image" && a && a.imageSrcSet ? void 0 : l,
          as: t
        },
        a
      ), Ut.set(u, l), e.querySelector(n) !== null || t === "style" && e.querySelector(Mn(u)) || t === "script" && e.querySelector(Rn(u)) || (t = e.createElement("link"), Wl(t, "link", l), Xl(t), e.head.appendChild(t)));
    }
  }
  function lm(l, t) {
    ua.m(l, t);
    var a = qe;
    if (a && l) {
      var e = t && typeof t.as == "string" ? t.as : "script", n = 'link[rel="modulepreload"][as="' + Et(e) + '"][href="' + Et(l) + '"]', u = n;
      switch (e) {
        case "audioworklet":
        case "paintworklet":
        case "serviceworker":
        case "sharedworker":
        case "worker":
        case "script":
          u = Ye(l);
      }
      if (!Ut.has(u) && (l = H({ rel: "modulepreload", href: l }, t), Ut.set(u, l), a.querySelector(n) === null)) {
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
        e = a.createElement("link"), Wl(e, "link", l), Xl(e), a.head.appendChild(e);
      }
    }
  }
  function tm(l, t, a) {
    ua.S(l, t, a);
    var e = qe;
    if (e && l) {
      var n = ue(e).hoistableStyles, u = Be(l);
      t = t || "default";
      var i = n.get(u);
      if (!i) {
        var f = { loading: 0, preload: null };
        if (i = e.querySelector(
          Mn(u)
        ))
          f.loading = 5;
        else {
          l = H(
            { rel: "stylesheet", href: l, "data-precedence": t },
            a
          ), (a = Ut.get(u)) && yf(l, a);
          var o = i = e.createElement("link");
          Xl(o), Wl(o, "link", l), o._p = new Promise(function(y, x) {
            o.onload = y, o.onerror = x;
          }), o.addEventListener("load", function() {
            f.loading |= 1;
          }), o.addEventListener("error", function() {
            f.loading |= 2;
          }), f.loading |= 4, $u(i, t, e);
        }
        i = {
          type: "stylesheet",
          instance: i,
          count: 1,
          state: f
        }, n.set(u, i);
      }
    }
  }
  function am(l, t) {
    ua.X(l, t);
    var a = qe;
    if (a && l) {
      var e = ue(a).hoistableScripts, n = Ye(l), u = e.get(n);
      u || (u = a.querySelector(Rn(n)), u || (l = H({ src: l, async: !0 }, t), (t = Ut.get(n)) && pf(l, t), u = a.createElement("script"), Xl(u), Wl(u, "link", l), a.head.appendChild(u)), u = {
        type: "script",
        instance: u,
        count: 1,
        state: null
      }, e.set(n, u));
    }
  }
  function em(l, t) {
    ua.M(l, t);
    var a = qe;
    if (a && l) {
      var e = ue(a).hoistableScripts, n = Ye(l), u = e.get(n);
      u || (u = a.querySelector(Rn(n)), u || (l = H({ src: l, async: !0, type: "module" }, t), (t = Ut.get(n)) && pf(l, t), u = a.createElement("script"), Xl(u), Wl(u, "link", l), a.head.appendChild(u)), u = {
        type: "script",
        instance: u,
        count: 1,
        state: null
      }, e.set(n, u));
    }
  }
  function hd(l, t, a, e) {
    var n = (n = J.current) ? Wu(n) : null;
    if (!n) throw Error(s(446));
    switch (l) {
      case "meta":
      case "title":
        return null;
      case "style":
        return typeof a.precedence == "string" && typeof a.href == "string" ? (t = Be(a.href), a = ue(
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
          var u = ue(
            n
          ).hoistableStyles, i = u.get(l);
          if (i || (n = n.ownerDocument || n, i = {
            type: "stylesheet",
            instance: null,
            count: 0,
            state: { loading: 0, preload: null }
          }, u.set(l, i), (u = n.querySelector(
            Mn(l)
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
            throw Error(s(528, ""));
          return i;
        }
        if (t && e !== null)
          throw Error(s(529, ""));
        return null;
      case "script":
        return t = a.async, a = a.src, typeof a == "string" && t && typeof t != "function" && typeof t != "symbol" ? (t = Ye(a), a = ue(
          n
        ).hoistableScripts, e = a.get(t), e || (e = {
          type: "script",
          instance: null,
          count: 0,
          state: null
        }, a.set(t, e)), e) : { type: "void", instance: null, count: 0, state: null };
      default:
        throw Error(s(444, l));
    }
  }
  function Be(l) {
    return 'href="' + Et(l) + '"';
  }
  function Mn(l) {
    return 'link[rel="stylesheet"][' + l + "]";
  }
  function md(l) {
    return H({}, l, {
      "data-precedence": l.precedence,
      precedence: null
    });
  }
  function nm(l, t, a, e) {
    l.querySelector('link[rel="preload"][as="style"][' + t + "]") ? e.loading = 1 : (t = l.createElement("link"), e.preload = t, t.addEventListener("load", function() {
      return e.loading |= 1;
    }), t.addEventListener("error", function() {
      return e.loading |= 2;
    }), Wl(t, "link", a), Xl(t), l.head.appendChild(t));
  }
  function Ye(l) {
    return '[src="' + Et(l) + '"]';
  }
  function Rn(l) {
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
            return t.instance = e, Xl(e), e;
          var n = H({}, a, {
            "data-href": a.href,
            "data-precedence": a.precedence,
            href: null,
            precedence: null
          });
          return e = (l.ownerDocument || l).createElement(
            "style"
          ), Xl(e), Wl(e, "style", n), $u(e, a.precedence, l), t.instance = e;
        case "stylesheet":
          n = Be(a.href);
          var u = l.querySelector(
            Mn(n)
          );
          if (u)
            return t.state.loading |= 4, t.instance = u, Xl(u), u;
          e = md(a), (n = Ut.get(n)) && yf(e, n), u = (l.ownerDocument || l).createElement("link"), Xl(u);
          var i = u;
          return i._p = new Promise(function(f, o) {
            i.onload = f, i.onerror = o;
          }), Wl(u, "link", e), t.state.loading |= 4, $u(u, a.precedence, l), t.instance = u;
        case "script":
          return u = Ye(a.src), (n = l.querySelector(
            Rn(u)
          )) ? (t.instance = n, Xl(n), n) : (e = a, (n = Ut.get(u)) && (e = H({}, a), pf(e, n)), l = l.ownerDocument || l, n = l.createElement("script"), Xl(n), Wl(n, "link", e), l.head.appendChild(n), t.instance = n);
        case "void":
          return null;
        default:
          throw Error(s(443, t.type));
      }
    else
      t.type === "stylesheet" && (t.state.loading & 4) === 0 && (e = t.instance, t.state.loading |= 4, $u(e, a.precedence, l));
    return t.instance;
  }
  function $u(l, t, a) {
    for (var e = a.querySelectorAll(
      'link[rel="stylesheet"][data-precedence],style[data-precedence]'
    ), n = e.length ? e[e.length - 1] : null, u = n, i = 0; i < e.length; i++) {
      var f = e[i];
      if (f.dataset.precedence === t) u = f;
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
  function yd(l, t, a) {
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
        var f = e.get(i);
        f ? f.push(u) : e.set(i, [u]);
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
          Mn(n)
        );
        if (u) {
          t = u._p, t !== null && typeof t == "object" && typeof t.then == "function" && (l.count++, l = Iu.bind(l), t.then(l, l)), a.state.loading |= 4, a.instance = u, Xl(u);
          return;
        }
        u = t.ownerDocument || t, e = md(e), (n = Ut.get(n)) && yf(e, n), u = u.createElement("link"), Xl(u);
        var i = u;
        i._p = new Promise(function(f, o) {
          i.onload = f, i.onerror = o;
        }), Wl(u, "link", e), a.instance = u;
      }
      l.stylesheets === null && (l.stylesheets = /* @__PURE__ */ new Map()), l.stylesheets.set(a, t), (t = a.state.preload) && (a.state.loading & 3) === 0 && (l.count++, a = Iu.bind(l), t.addEventListener("load", a), t.addEventListener("error", a));
    }
  }
  var gf = 0;
  function cm(l, t) {
    return l.stylesheets && l.count === 0 && li(l, l.stylesheets), 0 < l.count || 0 < l.imgCount ? function(a) {
      var e = setTimeout(function() {
        if (l.stylesheets && li(l, l.stylesheets), l.unsuspend) {
          var u = l.unsuspend;
          l.unsuspend = null, u();
        }
      }, 6e4 + t);
      0 < l.imgBytes && gf === 0 && (gf = 62500 * Xh());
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
    l.stylesheets = null, l.unsuspend !== null && (l.count++, Pu = /* @__PURE__ */ new Map(), t.forEach(fm, l), Pu = null, Iu.call(l));
  }
  function fm(l, t) {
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
    $$typeof: sl,
    Provider: null,
    Consumer: null,
    _currentValue: q,
    _currentValue2: q,
    _threadCount: 0
  };
  function sm(l, t, a, e, n, u, i, f, o) {
    this.tag = 1, this.containerInfo = l, this.pingCache = this.current = this.pendingChildren = null, this.timeoutHandle = -1, this.callbackNode = this.next = this.pendingContext = this.context = this.cancelPendingCommit = null, this.callbackPriority = 0, this.expirationTimes = di(-1), this.entangledLanes = this.shellSuspendCounter = this.errorRecoveryDisabledLanes = this.expiredLanes = this.warmLanes = this.pingedLanes = this.suspendedLanes = this.pendingLanes = 0, this.entanglements = di(0), this.hiddenUpdates = di(null), this.identifierPrefix = e, this.onUncaughtError = n, this.onCaughtError = u, this.onRecoverableError = i, this.pooledCache = null, this.pooledCacheLanes = 0, this.formState = o, this.incompleteTransitions = /* @__PURE__ */ new Map();
  }
  function bd(l, t, a, e, n, u, i, f, o, y, x, N) {
    return l = new sm(
      l,
      t,
      a,
      i,
      o,
      y,
      x,
      N,
      f
    ), t = 1, u === !0 && (t |= 24), u = ht(3, null, null, t), l.current = u, u.stateNode = l, t = $i(), t.refCount++, l.pooledCache = t, t.refCount++, u.memoizedState = {
      element: e,
      isDehydrated: a,
      cache: t
    }, lc(u), l;
  }
  function Sd(l) {
    return l ? (l = ve, l) : ve;
  }
  function Ed(l, t, a, e, n, u) {
    n = Sd(n), e.context === null ? e.context = n : e.pendingContext = n, e = ya(t), e.payload = { element: a }, u = u === void 0 ? null : u, u !== null && (e.callback = u), a = pa(l, e, t), a !== null && (ct(a, l, t), rn(a, l, t));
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
      var t = Ya(l, 67108864);
      t !== null && ct(t, l, 67108864), bf(l, 67108864);
    }
  }
  function Td(l) {
    if (l.tag === 13 || l.tag === 31) {
      var t = gt();
      t = hi(t);
      var a = Ya(l, t);
      a !== null && ct(a, l, t), bf(l, t);
    }
  }
  var ti = !0;
  function om(l, t, a, e) {
    var n = b.T;
    b.T = null;
    var u = _.p;
    try {
      _.p = 2, Sf(l, t, a, e);
    } finally {
      _.p = u, b.T = n;
    }
  }
  function rm(l, t, a, e) {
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
          var u = ne(n);
          if (u !== null)
            switch (u.tag) {
              case 3:
                if (u = u.stateNode, u.current.memoizedState.isDehydrated) {
                  var i = Ca(u.pendingLanes);
                  if (i !== 0) {
                    var f = u;
                    for (f.pendingLanes |= 2, f.entangledLanes |= 2; i; ) {
                      var o = 1 << 31 - rt(i);
                      f.entanglements[1] |= o, i &= ~o;
                    }
                    Yt(u), (il & 6) === 0 && (Yu = Zl() + 500, _n(0));
                  }
                }
                break;
              case 31:
              case 13:
                f = Ya(u, 2), f !== null && ct(f, u, 2), Gu(), bf(u, 2);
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
    if (ai = null, l = ee(l), l !== null) {
      var t = j(l);
      if (t === null) l = null;
      else {
        var a = t.tag;
        if (a === 13) {
          if (l = L(t), l !== null) return l;
          l = null;
        } else if (a === 31) {
          if (l = ll(t), l !== null) return l;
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
          case Kn:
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
  var Af = !1, Oa = null, Ua = null, Da = null, jn = /* @__PURE__ */ new Map(), Hn = /* @__PURE__ */ new Map(), Ma = [], dm = "mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset".split(
    " "
  );
  function Nd(l, t) {
    switch (l) {
      case "focusin":
      case "focusout":
        Oa = null;
        break;
      case "dragenter":
      case "dragleave":
        Ua = null;
        break;
      case "mouseover":
      case "mouseout":
        Da = null;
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
  function qn(l, t, a, e, n, u) {
    return l === null || l.nativeEvent !== u ? (l = {
      blockedOn: t,
      domEventName: a,
      eventSystemFlags: e,
      nativeEvent: u,
      targetContainers: [n]
    }, t !== null && (t = ne(t), t !== null && Ad(t)), l) : (l.eventSystemFlags |= e, t = l.targetContainers, n !== null && t.indexOf(n) === -1 && t.push(n), l);
  }
  function hm(l, t, a, e, n) {
    switch (t) {
      case "focusin":
        return Oa = qn(
          Oa,
          l,
          t,
          a,
          e,
          n
        ), !0;
      case "dragenter":
        return Ua = qn(
          Ua,
          l,
          t,
          a,
          e,
          n
        ), !0;
      case "mouseover":
        return Da = qn(
          Da,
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
          qn(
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
          qn(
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
  function _d(l) {
    var t = ee(l.target);
    if (t !== null) {
      var a = j(t);
      if (a !== null) {
        if (t = a.tag, t === 13) {
          if (t = L(a), t !== null) {
            l.blockedOn = t, Gf(l.priority, function() {
              Td(a);
            });
            return;
          }
        } else if (t === 31) {
          if (t = ll(a), t !== null) {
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
        return t = ne(a), t !== null && Ad(t), l.blockedOn = a, !1;
      t.shift();
    }
    return !0;
  }
  function Od(l, t, a) {
    ei(l) && a.delete(t);
  }
  function mm() {
    Af = !1, Oa !== null && ei(Oa) && (Oa = null), Ua !== null && ei(Ua) && (Ua = null), Da !== null && ei(Da) && (Da = null), jn.forEach(Od), Hn.forEach(Od);
  }
  function ni(l, t) {
    l.blockedOn === t && (l.blockedOn = null, Af || (Af = !0, c.unstable_scheduleCallback(
      c.unstable_NormalPriority,
      mm
    )));
  }
  var ui = null;
  function Ud(l) {
    ui !== l && (ui = l, c.unstable_scheduleCallback(
      c.unstable_NormalPriority,
      function() {
        ui === l && (ui = null);
        for (var t = 0; t < l.length; t += 3) {
          var a = l[t], e = l[t + 1], n = l[t + 2];
          if (typeof e != "function") {
            if (xf(e || a) === null)
              continue;
            break;
          }
          var u = ne(a);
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
  function Le(l) {
    function t(o) {
      return ni(o, l);
    }
    Oa !== null && ni(Oa, l), Ua !== null && ni(Ua, l), Da !== null && ni(Da, l), jn.forEach(t), Hn.forEach(t);
    for (var a = 0; a < Ma.length; a++) {
      var e = Ma[a];
      e.blockedOn === l && (e.blockedOn = null);
    }
    for (; 0 < Ma.length && (a = Ma[0], a.blockedOn === null); )
      _d(a), a.blockedOn === null && Ma.shift();
    if (a = (l.ownerDocument || l).$$reactFormReplay, a != null)
      for (e = 0; e < a.length; e += 3) {
        var n = a[e], u = a[e + 1], i = n[tt] || null;
        if (typeof u == "function")
          i || Ud(a);
        else if (i) {
          var f = null;
          if (u && u.hasAttribute("formAction")) {
            if (n = u, i = u[tt] || null)
              f = i.formAction;
            else if (xf(n) !== null) continue;
          } else f = i.action;
          typeof f == "function" ? a[e + 1] = f : (a.splice(e, 3), e -= 3), Ud(a);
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
  ii.prototype.render = Tf.prototype.render = function(l) {
    var t = this._internalRoot;
    if (t === null) throw Error(s(409));
    var a = t.current, e = gt();
    Ed(a, e, l, t, null, null);
  }, ii.prototype.unmount = Tf.prototype.unmount = function() {
    var l = this._internalRoot;
    if (l !== null) {
      this._internalRoot = null;
      var t = l.containerInfo;
      Ed(l.current, 2, null, l, null, null), Gu(), t[ae] = null;
    }
  };
  function ii(l) {
    this._internalRoot = l;
  }
  ii.prototype.unstable_scheduleHydration = function(l) {
    if (l) {
      var t = Lf();
      l = { blockedOn: null, target: l, priority: t };
      for (var a = 0; a < Ma.length && t !== 0 && t < Ma[a].priority; a++) ;
      Ma.splice(a, 0, l), a === 0 && _d(l);
    }
  };
  var Md = p.version;
  if (Md !== "19.2.3")
    throw Error(
      s(
        527,
        Md,
        "19.2.3"
      )
    );
  _.findDOMNode = function(l) {
    var t = l._reactInternals;
    if (t === void 0)
      throw typeof l.render == "function" ? Error(s(188)) : (l = Object.keys(l).join(","), Error(s(268, l)));
    return l = T(t), l = l !== null ? Z(l) : null, l = l === null ? null : l.stateNode, l;
  };
  var vm = {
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
        Ze = ci.inject(
          vm
        ), ot = ci;
      } catch {
      }
  }
  return Yn.createRoot = function(l, t) {
    if (!R(l)) throw Error(s(299));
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
    ), l[ae] = t.current, nf(l), new Tf(t);
  }, Yn.hydrateRoot = function(l, t, a) {
    if (!R(l)) throw Error(s(299));
    var e = !1, n = "", u = Yo, i = Lo, f = Go, o = null;
    return a != null && (a.unstable_strictMode === !0 && (e = !0), a.identifierPrefix !== void 0 && (n = a.identifierPrefix), a.onUncaughtError !== void 0 && (u = a.onUncaughtError), a.onCaughtError !== void 0 && (i = a.onCaughtError), a.onRecoverableError !== void 0 && (f = a.onRecoverableError), a.formState !== void 0 && (o = a.formState)), t = bd(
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
      f,
      Dd
    ), t.context = Sd(null), a = t.current, e = gt(), e = hi(e), n = ya(e), n.callback = null, pa(a, n, e), a = e, t.current.lanes = a, we(t, a), Yt(t), l[ae] = t.current, nf(l), new ii(t);
  }, Yn.version = "19.2.3", Yn;
}
var Xd;
function zm() {
  if (Xd) return Nf.exports;
  Xd = 1;
  function c() {
    if (!(typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ > "u" || typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE != "function"))
      try {
        __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(c);
      } catch (p) {
        console.error(p);
      }
  }
  return c(), Nf.exports = Tm(), Nf.exports;
}
var Nm = zm(), nl = Rf();
const _m = (c) => c.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase(), Om = (c) => c.replace(
  /^([A-Z])|[\s-_]+(\w)/g,
  (p, E, s) => s ? s.toUpperCase() : E.toLowerCase()
), Qd = (c) => {
  const p = Om(c);
  return p.charAt(0).toUpperCase() + p.slice(1);
}, Zd = (...c) => c.filter((p, E, s) => !!p && p.trim() !== "" && s.indexOf(p) === E).join(" ").trim(), Um = (c) => {
  for (const p in c)
    if (p.startsWith("aria-") || p === "role" || p === "title")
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
    color: c = "currentColor",
    size: p = 24,
    strokeWidth: E = 2,
    absoluteStrokeWidth: s,
    className: R = "",
    children: j,
    iconNode: L,
    ...ll
  }, U) => nl.createElement(
    "svg",
    {
      ref: U,
      ...Dm,
      width: p,
      height: p,
      stroke: c,
      strokeWidth: s ? Number(E) * 24 / Number(p) : E,
      className: Zd("lucide", R),
      ...!j && !Um(ll) && { "aria-hidden": "true" },
      ...ll
    },
    [
      ...L.map(([T, Z]) => nl.createElement(T, Z)),
      ...Array.isArray(j) ? j : [j]
    ]
  )
);
const ia = (c, p) => {
  const E = nl.forwardRef(
    ({ className: s, ...R }, j) => nl.createElement(Mm, {
      ref: j,
      iconNode: p,
      className: Zd(
        `lucide-${_m(Qd(c))}`,
        `lucide-${c}`,
        s
      ),
      ...R
    })
  );
  return E.displayName = Qd(c), E;
};
const Rm = [
  [
    "path",
    {
      d: "M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2",
      key: "169zse"
    }
  ]
], fi = ia("activity", Rm);
const Cm = [
  ["path", { d: "M3 19V5", key: "rwsyhb" }],
  ["path", { d: "m13 6-6 6 6 6", key: "1yhaz7" }],
  ["path", { d: "M7 12h14", key: "uoisry" }]
], jm = ia("arrow-left-to-line", Cm);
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
], qm = ia("clipboard-list", Hm);
const Bm = [
  ["path", { d: "M15 3h6v6", key: "1q9fwt" }],
  ["path", { d: "M10 14 21 3", key: "gplh6r" }],
  ["path", { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6", key: "a6xqqp" }]
], Ym = ia("external-link", Bm);
const Lm = [
  ["path", { d: "m9 10 3-3 3 3", key: "11gsxs" }],
  ["path", { d: "M12 13V7", key: "h0r20n" }],
  ["rect", { width: "20", height: "14", x: "2", y: "3", rx: "2", key: "48i651" }],
  ["path", { d: "M12 17v4", key: "1riwvh" }],
  ["path", { d: "M8 21h8", key: "1ev6f3" }]
], Gm = ia("monitor-up", Lm);
const Xm = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }],
  ["path", { d: "M9 3v18", key: "fh3hqa" }],
  ["path", { d: "m16 15-3-3 3-3", key: "14y99z" }]
], Qm = ia("panel-left-close", Xm);
const Vm = [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }],
  ["path", { d: "M9 3v18", key: "fh3hqa" }],
  ["path", { d: "m14 9 3 3-3 3", key: "8010ee" }]
], Zm = ia("panel-left-open", Vm);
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
], wm = ia("shield-alert", Km);
const Jm = [
  ["circle", { cx: "12", cy: "8", r: "5", key: "1hypcn" }],
  ["path", { d: "M20 21a8 8 0 0 0-16 0", key: "rfgkzh" }]
], Kd = ia("user-round", Jm), wd = "登录状态待确认", km = {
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
function Jd(c, { hasController: p = !1 } = {}) {
  const E = Pl(c.task) ? c.task : Pl(c.job) ? c.job : {}, s = Pl(c.browser) ? c.browser : {}, R = dl(c.executionMode) ?? "PREVIEW_READONLY", j = Pl(c.browserBridge) ? c.browserBridge : {}, L = Pl(c.counts) ? c.counts : E, ll = Gn(L.target ?? L.total), U = Pm({
    total: ll,
    completed: Gn(L.completed),
    failed: Gn(L.failed),
    needsHuman: Gn(L.blocked ?? L.needsHuman),
    visitedProfiles: typeof L.visitedProfiles == "number" ? L.visitedProfiles : void 0
  }), T = dl(c.status ?? E.status) ?? "IDLE", Z = Pl(c.currentContact) ? c.currentContact : null, H = dl(c.taskId ?? E.taskId);
  return {
    bridge: j,
    bridgeMode: R === "BROWSER_BRIDGE",
    bridgeAuthenticated: dl(j.status) === "AUTHENTICATED",
    account: lv(Pl(c.account) ? c.account : null, s),
    browser: s,
    counts: L,
    total: ll,
    progress: U,
    fields: av(
      Pl(c.currentRecord) ? c.currentRecord : null,
      Array.isArray(c.currentEvidence) ? c.currentEvidence : []
    ),
    recent: nv(Array.isArray(c.recentResults) ? c.recentResults.filter(Pl) : []),
    status: T,
    statusLabel: km[T] ?? T,
    phaseLabel: Wm[dl(c.phase ?? E.phase) ?? ""] ?? "等待开始",
    operator: dl(c.currentOperatorLabel) ?? "等待下一步",
    controlled: R === "ELECTRON_CONTROLLED" && p,
    availability: Pl(c.controlAvailability) ? c.controlAvailability : {},
    taskId: H,
    epoch: Gn(c.epoch ?? E.epoch),
    needsHuman: T === "BLOCKED" || s.needsHuman === !0 || U.needsHuman > 0,
    contactName: H ? (Z && dl(Z.fullName)) ?? "当前联系人" : "等待开始",
    blockedReason: dl(c.blockedReason ?? E.blockedReason),
    nextStepLabel: $m[dl(c.safeNextStep ?? E.safeNextStep) ?? ""] ?? "请人工确认"
  };
}
function Fm(c) {
  return {
    UNPAIRED: "尚未连接",
    PAIRING: "正在配对",
    WAITING_FOR_LOGIN: "等待你登录",
    SECURITY_CHECK: "等待你完成安全验证",
    UNKNOWN: "页面状态待确认"
  }[c] ?? "等待连接";
}
const Im = [
  ["fullName", "联系人姓名"],
  ["title", "当前职位"],
  ["companyName", "所属公司"],
  ["linkedinUrl", "LinkedIn 主页"],
  ["sourceUrl", "采集来源"],
  ["collectedAt", "采集时间"]
];
function Pm(c) {
  const p = Ln(c.completed), E = Ln(c.failed), s = Ln(c.needsHuman), R = Ln(c.total), j = Ln(c.visitedProfiles ?? 0), L = Math.max(j, p + E), ll = L === 0 ? 0 : Math.min(100, Math.max(0, Math.round(p / L * 100)));
  return { processed: L, pending: Math.max(0, R - p), percent: ll, needsHuman: s };
}
function lv(c, p) {
  const E = p.status === "已登录", s = p.status === wd;
  return !c || !E ? {
    name: E ? "正在读取账号资料" : s ? "登录状态待确认" : "尚未登录",
    role: E ? "等待资料页返回" : s ? "当前页面无法判定，请打开领英首页或个人主页" : "请在右侧登录 LinkedIn",
    company: null,
    location: null,
    observedAt: null,
    avatarAvailable: !1,
    avatarUrl: null
  } : {
    name: dl(c.fullName) ?? "账号资料未返回",
    role: dl(c.title) ? `资料声明职位：${dl(c.title)}` : dl(c.headline) ?? "职位尚未声明",
    company: dl(c.companyName) ? `资料声明公司：${dl(c.companyName)}` : null,
    location: dl(c.location),
    observedAt: dl(c.observedAt),
    avatarAvailable: c.avatarAvailable === !0,
    avatarUrl: tv(c.avatarUrl)
  };
}
function tv(c) {
  const p = dl(c);
  if (!p) return null;
  try {
    const E = new URL(p);
    return E.protocol !== "https:" ? null : /^(?:[^.]+\.)*licdn\.(?:com|cn)$/u.test(E.hostname) ? E.href : null;
  } catch {
    return null;
  }
}
function av(c, p = []) {
  const E = ev(c), s = Pl(E?.fieldStates) ? E.fieldStates : null, R = p.length > 0 ? p : Array.isArray(c?.evidence) ? c.evidence : [];
  return Im.map(([j, L]) => {
    const ll = dl(E?.[j]), U = R.find((T) => Pl(T) && T.field === j);
    return {
      key: j,
      name: L,
      value: ll,
      valueLabel: ll ?? "尚未获取",
      status: dl(s?.[j]) ?? "等待获取",
      evidence: Pl(U) ? dl(U.excerpt) : null
    };
  });
}
function ev(c) {
  if (!c) return null;
  if (!Pl(c.identity)) return c;
  const p = Array.isArray(c.currentRoles) ? c.currentRoles.filter(Pl) : [], E = p.length === 1 ? p[0] : null;
  return {
    fullName: c.identity.fullName ?? null,
    title: E?.title ?? null,
    companyName: E?.companyName ?? null,
    linkedinUrl: c.canonicalProfileUrl ?? null,
    sourceUrl: c.canonicalProfileUrl ?? null,
    collectedAt: c.observedAt ?? null,
    fieldStates: p.length > 1 ? { title: "未知", companyName: "未知" } : c.fieldStates,
    evidence: c.evidence
  };
}
function nv(c) {
  return c.map((p, E) => ({
    recordId: dl(p.recordId) ?? `record-${E}`,
    name: dl(p.fullName) ?? "未命名联系人",
    title: dl(p.title) ?? "职位尚未获取",
    company: dl(p.companyName) ?? "公司尚未获取",
    linkedinUrl: dl(p.linkedinUrl),
    sourceUrl: dl(p.sourceUrl),
    collectedAt: dl(p.collectedAt),
    status: dl(p.status) ?? "状态未知"
  }));
}
function dl(c) {
  return typeof c == "string" && c.trim() !== "" ? c : null;
}
function Pl(c) {
  return c !== null && typeof c == "object" && !Array.isArray(c);
}
function Ln(c) {
  return Number.isFinite(c) && c >= 0 ? c : 0;
}
function Gn(c) {
  return typeof c == "number" && Number.isFinite(c) && c >= 0 ? c : 0;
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
function ov(c) {
  return c.observedAt ? `/api/account/avatar?v=${encodeURIComponent(c.observedAt)}` : null;
}
function rv({
  state: c,
  controller: p,
  liveControls: E = null,
  liveLog: s = [],
  statusLabelOverride: R = null,
  view: j,
  focusLogin: L = !1,
  onFocusLogin: ll,
  onExitFocus: U,
  eyebrow: T = "领英 · 本地采集",
  avatarSrc: Z = ov,
  readonlyNote: H = "仅桌面应用可执行采集；当前为本机只读预览。",
  showFocusControls: hl = !0,
  roundSearchLabel: Yl = null
}) {
  const _l = j ?? Jd(
    c.runtime,
    { hasController: p !== null }
  ), { account: ul, browser: ft, counts: Ml, total: jt, progress: sl, fields: Vl, recent: zl, status: P, statusLabel: G, phaseLabel: Ol, operator: lt, controlled: $l, availability: Ll, taskId: Nl, epoch: bt, needsHuman: st } = _l, xl = E !== null, [b, _] = nl.useState(""), [q, cl] = nl.useState(""), [fl, d] = nl.useState(""), [z, O] = nl.useState("5"), [D, Q] = nl.useState("3"), [J, tl] = nl.useState(["PERSON_BASIC", "EXPERIENCE"]), [Al, ml] = nl.useState(!1), [ca, Ia] = nl.useState(!1), Pa = si(Ml.completed), Qn = si(Ml.failed), Gt = sl.processed, le = sl.percent, te = P === "COMPLETED" || P === "CANCELLED", oi = xl && ul.name === fv, Vn = xl && ul.role === "职位尚未声明" ? "——" : ul.role, Ge = xl && ul.name === sv ? "已登录" : ul.name, Xt = nl.useMemo(() => E ? { start: E.canStart, pause: !1, rerun: !1, end: !1 } : {
    start: $l && Ll.startTask !== !1 && P === "IDLE" && b.trim().length > 0,
    pause: $l && Ll.pauseAndTakeOver !== !1 && P === "RUNNING" && Nl !== null,
    rerun: $l && Ll.rerunCurrent !== !1 && P === "PAUSED" && Nl !== null,
    end: $l && Ll.endTask !== !1 && P === "RUNNING" && Nl !== null
  }, [Ll, $l, Nl, b, P, E]);
  async function Xe(X) {
    if (X.preventDefault(), !!Xt.start) {
      if (E) {
        ml(!0);
        try {
          await E.onStart(Number(z), b.trim());
        } finally {
          ml(!1);
        }
        return;
      }
      if (p) {
        ml(!0);
        try {
          await p.startTask({
            requestNonce: `renderer-${Date.now()}-${Math.random().toString(36).slice(2)}`,
            search: { keyword: b.trim(), title: q.trim(), location: fl.trim() },
            scope: [...J].sort(),
            targetCount: Number(z),
            activityLimit: Number(D)
          });
        } finally {
          ml(!1);
        }
      }
    }
  }
  async function Qe(X) {
    if (!(!p || !Nl || Al) && !(X === "endTask" && typeof window.confirm == "function" && !window.confirm("确认结束当前采集任务？已保存的联系人会保留。"))) {
      ml(!0);
      try {
        await p[X]({ taskId: Nl, expectedEpoch: bt });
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
        hl && (L ? /* @__PURE__ */ h.jsx("button", { type: "button", className: "focus-exit", onClick: U, children: "退出专注" }) : /* @__PURE__ */ h.jsx("button", { type: "button", className: "focus-login", onClick: ll, children: "专注登录/验证" })),
        /* @__PURE__ */ h.jsx("span", { className: `collection-status${te ? " is-done" : ""}`, children: R ?? G })
      ] })
    ] }) }),
    /* @__PURE__ */ h.jsxs("div", { className: "collection-panel-body", children: [
      L && /* @__PURE__ */ h.jsx("p", { className: "focus-note", children: "Google/Apple 可能要求额外安全验证；如系统凭据不可用，请使用页面提供的其它方式或 LinkedIn 邮箱密码。应用不会代替你点击或输入验证码。" }),
      /* @__PURE__ */ h.jsxs("form", { className: "collection-card task-card collection-form", onSubmit: Xe, "aria-label": "采集条件", children: [
        /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
          /* @__PURE__ */ h.jsx(qm, { size: 16 }),
          /* @__PURE__ */ h.jsx("span", { children: "采集条件" })
        ] }),
        !xl && /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
          "关键词 *",
          /* @__PURE__ */ h.jsx("input", { "aria-label": "关键词", value: b, onChange: (X) => _(X.target.value), placeholder: "例如：工业自动化" })
        ] }),
        !xl && /* @__PURE__ */ h.jsxs("div", { className: "collection-field-row", children: [
          /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
            "职位",
            /* @__PURE__ */ h.jsx("input", { "aria-label": "职位", value: q, onChange: (X) => cl(X.target.value) })
          ] }),
          /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
            "地区",
            /* @__PURE__ */ h.jsx("input", { "aria-label": "地区", value: fl, onChange: (X) => d(X.target.value) })
          ] })
        ] }),
        xl && /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
          "关键词（可选）",
          /* @__PURE__ */ h.jsx("input", { "aria-label": "关键词", value: b, onChange: (X) => _(X.target.value), placeholder: "留空则采集当前页面已经搜好的结果" })
        ] }),
        xl && /* @__PURE__ */ h.jsx("p", { className: "readonly-note", children: "填了关键词，点开始会自动帮你跳转到领英搜索结果页再采集；留空则维持现状，采集你已经在右侧页面搜过的结果。职位、地区暂不支持，可以写进关键词里。" }),
        /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
          "目标数量",
          /* @__PURE__ */ h.jsx("select", { "aria-label": "目标数量", value: z, onChange: (X) => O(X.target.value), children: (xl ? iv : cv).map((X) => /* @__PURE__ */ h.jsxs("option", { value: X, children: [
            X,
            " 位"
          ] }, X)) })
        ] }),
        !xl && /* @__PURE__ */ h.jsxs("label", { className: "collection-field", children: [
          "动态读取上限",
          /* @__PURE__ */ h.jsxs("select", { "aria-label": "动态读取上限", value: D, onChange: (X) => Q(X.target.value), children: [
            /* @__PURE__ */ h.jsx("option", { value: "0", children: "0 条" }),
            /* @__PURE__ */ h.jsx("option", { value: "3", children: "3 条" }),
            /* @__PURE__ */ h.jsx("option", { value: "5", children: "5 条" })
          ] })
        ] }),
        xl ? /* @__PURE__ */ h.jsxs("fieldset", { className: "scope-fieldset", children: [
          /* @__PURE__ */ h.jsx("legend", { children: "采集内容" }),
          /* @__PURE__ */ h.jsx("p", { className: "scope-full-note", children: "全量采集：基础资料、经历、简介、教育、技能、联系方式（仅页面明确展示的）、近期动态、关注者数、头像，以及页面上出现的其余全部公开模块。读不到的字段如实留空，不猜测。" })
        ] }) : /* @__PURE__ */ h.jsxs("fieldset", { className: "scope-fieldset", children: [
          /* @__PURE__ */ h.jsx("legend", { children: "采集内容" }),
          uv.map(([X, Zl]) => /* @__PURE__ */ h.jsxs("label", { children: [
            /* @__PURE__ */ h.jsx(
              "input",
              {
                type: "checkbox",
                checked: J.includes(X),
                onChange: (ri) => tl((Ve) => ri.target.checked ? [...Ve, X] : Ve.filter((Zn) => Zn !== X))
              }
            ),
            Zl
          ] }, X))
        ] }),
        /* @__PURE__ */ h.jsx("button", { className: "start-collection-button", type: "submit", disabled: !Xt.start || Al, children: "开始采集" }),
        !$l && !E && /* @__PURE__ */ h.jsx("p", { className: "readonly-note", children: H })
      ] }),
      /* @__PURE__ */ h.jsxs("section", { className: "collection-card account-card", "aria-labelledby": "account-title", children: [
        /* @__PURE__ */ h.jsx(dv, { account: ul, avatarSrc: Z }),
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
            /* @__PURE__ */ h.jsx("h2", { id: "account-title", children: Ge }),
            /* @__PURE__ */ h.jsx("p", { children: Vn }),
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
          /* @__PURE__ */ h.jsx(fi, { size: 15 }),
          /* @__PURE__ */ h.jsx("span", { children: "任务状态" })
        ] }),
        /* @__PURE__ */ h.jsx("h2", { id: "status-title", children: _l.contactName }),
        /* @__PURE__ */ h.jsxs("p", { className: "current-action", children: [
          lt,
          " · ",
          Ol
        ] }),
        te ? /* @__PURE__ */ h.jsxs("p", { className: "safe-next-step", children: [
          "已结束：",
          si(Ml.completed),
          " 已完成 / ",
          si(Ml.failed),
          " 失败，可在下方查看结果"
        ] }) : /* @__PURE__ */ h.jsxs("p", { className: "safe-next-step", children: [
          "下一步：",
          _l.nextStepLabel
        ] }),
        Yl && /* @__PURE__ */ h.jsxs("p", { className: "round-search-label", children: [
          "本轮搜索条件：",
          Yl
        ] }),
        /* @__PURE__ */ h.jsx("progress", { max: 100, value: le, "aria-label": "采集成功率" }),
        /* @__PURE__ */ h.jsxs("div", { className: "progress-meta", children: [
          /* @__PURE__ */ h.jsxs("span", { children: [
            "已获取 ",
            Pa,
            " 位 · 共处理 ",
            Gt,
            " 位"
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
            /* @__PURE__ */ h.jsx("strong", { children: Qn }),
            /* @__PURE__ */ h.jsx("span", { children: "失败" })
          ] }),
          /* @__PURE__ */ h.jsxs("div", { children: [
            /* @__PURE__ */ h.jsx("strong", { children: sl.needsHuman }),
            /* @__PURE__ */ h.jsx("span", { children: "人工处理" })
          ] })
        ] }),
        _l.blockedReason && /* @__PURE__ */ h.jsx("p", { className: "blocked-reason", children: _l.blockedReason })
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
        /* @__PURE__ */ h.jsx("div", { className: "field-list", "aria-live": "polite", children: Vl.map((X) => /* @__PURE__ */ h.jsxs("article", { className: "field-row", children: [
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
        /* @__PURE__ */ h.jsx("div", { className: "control-row", children: E ? /* @__PURE__ */ h.jsxs(h.Fragment, { children: [
          /* @__PURE__ */ h.jsx("button", { type: "button", onClick: () => {
            E.onPause();
          }, disabled: !E.canPause || Al, children: "暂停" }),
          /* @__PURE__ */ h.jsx("button", { type: "button", onClick: () => {
            E.onResume();
          }, disabled: !E.canResume || Al, children: "继续" }),
          /* @__PURE__ */ h.jsx("button", { type: "button", className: "danger-control", onClick: () => {
            E.onStop();
          }, disabled: !E.canStop || Al, children: "停止" })
        ] }) : /* @__PURE__ */ h.jsxs(h.Fragment, { children: [
          /* @__PURE__ */ h.jsx("button", { type: "button", onClick: () => {
            Qe("pauseAndTakeOver");
          }, disabled: !Xt.pause || Al, children: "暂停并接管" }),
          /* @__PURE__ */ h.jsx("button", { type: "button", onClick: () => {
            Qe("rerunCurrent");
          }, disabled: !Xt.rerun || Al, children: "从当前人物重新执行" }),
          /* @__PURE__ */ h.jsx("button", { type: "button", className: "danger-control", onClick: () => {
            Qe("endTask");
          }, disabled: !Xt.end || Al, children: "结束任务" })
        ] }) }),
        P === "PAUSED" && !E && /* @__PURE__ */ h.jsx("p", { className: "control-hint", children: "右侧页面已交给你；重新执行会从当前人物的规范主页开始。" }),
        E && P === "PAUSED" && /* @__PURE__ */ h.jsx("p", { className: "control-hint", children: "已在当前动作边界暂停；点「继续」从断点接着采。" })
      ] }),
      E && /* @__PURE__ */ h.jsxs("section", { className: "collection-card log-card", "aria-labelledby": "log-title", children: [
        /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
          /* @__PURE__ */ h.jsx(fi, { size: 15 }),
          /* @__PURE__ */ h.jsx("span", { children: "执行过程" })
        ] }),
        /* @__PURE__ */ h.jsx("h2", { id: "log-title", children: "执行日志" }),
        /* @__PURE__ */ h.jsx("div", { className: "execution-log", "aria-live": "polite", "aria-label": "执行日志列表", children: s.length === 0 ? /* @__PURE__ */ h.jsx("p", { className: "empty-state", children: "开始采集后，每一步都会显示在这里。" }) : s.slice(0, 12).map((X, Zl) => /* @__PURE__ */ h.jsxs("article", { className: "log-row", children: [
          /* @__PURE__ */ h.jsx("span", { className: "log-time", children: mv(X.at) }),
          /* @__PURE__ */ h.jsx("span", { className: "log-note", children: X.note ?? X.step ?? "—" }),
          /* @__PURE__ */ h.jsx("span", { className: "log-status", children: X.status ?? "" })
        ] }, `${X.at}-${Zl}`)) })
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
          zl.length > 8 && /* @__PURE__ */ h.jsx("button", { type: "button", className: "view-all-button", onClick: () => Ia((X) => !X), children: ca ? "收起" : `查看全部（${zl.length}）` })
        ] }),
        /* @__PURE__ */ h.jsx("div", { className: "recent-results", "aria-live": "polite", children: zl.length === 0 ? /* @__PURE__ */ h.jsx("p", { className: "empty-state", children: "完成采集后，结果会显示在这里。" }) : (ca ? zl : zl.slice(0, 8)).map((X) => /* @__PURE__ */ h.jsxs("article", { className: "result-row", children: [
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
function dv({ account: c, avatarSrc: p }) {
  const E = c.avatarAvailable ? p(c) : null, [s, R] = nl.useState(!1);
  return nl.useEffect(() => {
    R(!1);
  }, [E]), !E || s ? /* @__PURE__ */ h.jsx("div", { className: "account-avatar-fallback", children: /* @__PURE__ */ h.jsx(Kd, { size: 20 }) }) : /* @__PURE__ */ h.jsx(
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
function hv({
  bridge: c,
  copy: p,
  onBeginLogin: E,
  onFocusBrowser: s,
  disabled: R = !1,
  unavailableNote: j,
  eyebrow: L = "领英 · 系统浏览器",
  statusLabel: ll
}) {
  const U = kd(c.status) ?? "UNPAIRED";
  return /* @__PURE__ */ h.jsxs("aside", { className: "guided-panel", "aria-label": "采集任务面板", children: [
    /* @__PURE__ */ h.jsx("header", { className: "panel-header collection-header", children: /* @__PURE__ */ h.jsxs("div", { className: "panel-header-title-row", children: [
      /* @__PURE__ */ h.jsxs("div", { children: [
        /* @__PURE__ */ h.jsx("span", { className: "eyebrow", children: L }),
        /* @__PURE__ */ h.jsx("h1", { children: "领英采集工作台" })
      ] }),
      /* @__PURE__ */ h.jsx("div", { className: "header-actions", children: /* @__PURE__ */ h.jsx("span", { className: "collection-status", children: ll ?? Fm(U) }) })
    ] }) }),
    /* @__PURE__ */ h.jsx("div", { className: "collection-panel-body login-assistant-body", children: /* @__PURE__ */ h.jsxs("section", { className: "collection-card task-card login-assistant-card", "aria-labelledby": "browser-login-title", children: [
      /* @__PURE__ */ h.jsxs("div", { className: "collection-card-heading", children: [
        /* @__PURE__ */ h.jsx(Gm, { size: 16 }),
        /* @__PURE__ */ h.jsx("span", { children: "登录助手" })
      ] }),
      /* @__PURE__ */ h.jsx("h2", { id: "browser-login-title", children: p.heading }),
      /* @__PURE__ */ h.jsx("p", { children: p.description }),
      /* @__PURE__ */ h.jsx("ol", { className: "login-steps", children: p.steps.map((T) => /* @__PURE__ */ h.jsx("li", { children: T }, T)) }),
      p.primaryLabel && /* @__PURE__ */ h.jsx("button", { type: "button", className: "start-collection-button", onClick: E, disabled: R, children: p.primaryLabel }),
      p.secondaryLabel && /* @__PURE__ */ h.jsx("button", { type: "button", className: "secondary-browser-button", onClick: s, disabled: R, children: p.secondaryLabel }),
      j && /* @__PURE__ */ h.jsx("p", { className: "readonly-note", children: j })
    ] }) })
  ] });
}
function mv(c) {
  const p = new Date(c);
  if (Number.isNaN(p.getTime())) return "--:--:--";
  const E = (s) => String(s).padStart(2, "0");
  return `${E(p.getHours())}:${E(p.getMinutes())}:${E(p.getSeconds())}`;
}
function kd(c) {
  return typeof c == "string" && c.trim() !== "" ? c : null;
}
function si(c) {
  return typeof c == "number" && Number.isFinite(c) && c >= 0 ? c : 0;
}
function vv(c) {
  const p = new Date(c);
  if (Number.isNaN(p.getTime())) return "时间未知";
  const E = (s) => String(s).padStart(2, "0");
  return `${E(p.getMonth() + 1)}/${E(p.getDate())} ${E(p.getHours())}:${E(p.getMinutes())}`;
}
const Cf = {
  status: "IDLE",
  currentStep: null,
  currentStepLabel: null,
  currentProfileUrl: null,
  counts: { target: 0, completed: 0, failed: 0, blocked: 0 },
  visitedProfiles: 0,
  searchIntent: null,
  searchVariants: [],
  searchRounds: [],
  searchHitCounts: {},
  blockedReason: null,
  blockedLabel: null,
  notice: null,
  quota: { used: 0, limit: 0 },
  records: [],
  log: []
};
function yv(c = globalThis) {
  const p = c.chrome?.runtime;
  return !p || typeof p.sendMessage != "function" ? null : (E) => p.sendMessage(E);
}
function pv(c) {
  if (!Lt(c)) return Cf;
  const p = Lt(c.counts) ? c.counts : {}, E = typeof c.status == "string" ? c.status : "IDLE";
  return {
    status: ["IDLE", "RUNNING", "PAUSED", "BLOCKED", "COMPLETED", "STOPPED"].includes(E) ? E : "IDLE",
    currentStep: El(c.currentStep),
    currentStepLabel: El(c.currentStepLabel),
    currentProfileUrl: El(c.currentProfileUrl),
    counts: {
      target: Dt(p.target),
      completed: Dt(p.completed),
      failed: Dt(p.failed),
      blocked: Dt(p.blocked)
    },
    visitedProfiles: Dt(c.visitedProfiles),
    searchIntent: Lt(c.searchIntent) ? {
      original: El(c.searchIntent.original) ?? "",
      degraded: c.searchIntent.degraded === !0,
      reason: El(c.searchIntent.reason),
      activeSources: (Array.isArray(c.searchIntent.activeSources) ? c.searchIntent.activeSources : []).filter((s) => typeof s == "string"),
      activeSourceCount: Dt(c.searchIntent.activeSourceCount)
    } : null,
    searchVariants: (Array.isArray(c.searchVariants) ? c.searchVariants : []).filter(Lt).map((s) => ({
      query: El(s.query) ?? "",
      lang: El(s.lang) ?? "",
      kind: El(s.kind) ?? "",
      cardsRead: Dt(s.cardsRead),
      collected: Dt(s.collected)
    })),
    searchRounds: (Array.isArray(c.searchRounds) ? c.searchRounds : []).filter(Lt).map((s) => ({
      query: El(s.query) ?? "",
      lang: El(s.lang) ?? "",
      kind: El(s.kind) ?? "",
      cardsRead: Dt(s.cardsRead),
      collected: Dt(s.collected)
    })),
    searchHitCounts: Lt(c.searchHitCounts) ? Object.fromEntries(Object.entries(c.searchHitCounts).filter(([, s]) => typeof s == "number" && Number.isFinite(s) && s >= 0)) : {},
    blockedReason: El(c.blockedReason),
    blockedLabel: El(c.blockedLabel),
    notice: El(c.notice),
    quota: {
      used: Dt(Lt(c.quota) ? c.quota.used : 0),
      limit: Dt(Lt(c.quota) ? c.quota.limit : 0)
    },
    records: (Array.isArray(c.records) ? c.records : []).filter(Lt).map((s) => ({
      profileUrl: El(s.profileUrl) ?? "",
      fullName: El(s.fullName),
      headline: El(s.headline),
      currentTitle: El(s.currentTitle),
      currentCompany: El(s.currentCompany),
      location: El(s.location),
      presentConfirmed: s.presentConfirmed === !0,
      collectedAt: El(s.collectedAt)
    })),
    log: (Array.isArray(c.log) ? c.log : []).filter(Lt).map((s) => ({
      at: El(s.at) ?? "",
      step: El(s.step),
      status: El(s.status),
      note: El(s.note)
    }))
  };
}
function gv(c) {
  const p = async (E) => {
    try {
      return pv(await c(E));
    } catch {
      return Cf;
    }
  };
  return {
    getState: () => p({ type: "AIVOYA_GET_STATE" }),
    start: (E, s) => p({ type: "AIVOYA_TASK_START", input: { targetCount: E, ...s ? { keyword: s } : {} } }),
    pause: () => p({ type: "AIVOYA_TASK_PAUSE" }),
    resume: () => p({ type: "AIVOYA_TASK_RESUME" }),
    stop: () => p({ type: "AIVOYA_TASK_STOP" })
  };
}
function bv(c, p = 1e3) {
  const [E, s] = nl.useState(Cf), R = nl.useRef(!0), j = nl.useCallback((L) => {
    R.current && s(L);
  }, []);
  return nl.useEffect(() => {
    if (R.current = !0, !c) return () => {
      R.current = !1;
    };
    c.getState().then(j);
    const L = setInterval(() => {
      c.getState().then(j);
    }, p);
    return () => {
      R.current = !1, clearInterval(L);
    };
  }, [c, p, j]), { state: E, apply: j };
}
const Sv = {
  IDLE: "等待开始",
  RUNNING: "正在采集",
  PAUSED: "已暂停",
  BLOCKED: "需要人工处理",
  COMPLETED: "已完成",
  STOPPED: "已停止"
};
function Ev(c) {
  return Sv[c] ?? c;
}
function xv(c) {
  return c.status === "IDLE" && c.records.length === 0 ? {} : {
    status: c.status === "STOPPED" ? "CANCELLED" : c.status,
    taskId: c.status === "IDLE" ? null : "extension-task",
    counts: {
      target: c.counts.target,
      discovered: c.counts.completed + c.counts.failed,
      completed: c.counts.completed,
      failed: c.counts.failed,
      blocked: c.counts.blocked,
      visitedProfiles: c.visitedProfiles
    },
    ...c.searchIntent ? { searchIntent: c.searchIntent } : {},
    ...c.searchVariants.length > 0 ? { searchVariants: c.searchVariants } : {},
    ...c.searchRounds.length > 0 ? { searchRounds: c.searchRounds } : {},
    ...Object.keys(c.searchHitCounts).length > 0 ? { searchHitCounts: c.searchHitCounts } : {},
    // 任务跑完后 currentStepLabel 会被清空；「等待下一步」是进行时用语，
    // 结束态还挂着会和下面「已结束」的收尾文案对不上，换成明确的收尾态。
    currentOperatorLabel: c.currentStepLabel ?? (c.status === "COMPLETED" || c.status === "STOPPED" ? "任务已结束" : "等待下一步"),
    blockedReason: [c.blockedLabel, c.notice].filter(Boolean).join(" · ") || null,
    currentContact: c.currentProfileUrl ? { fullName: Av(c) ?? c.currentProfileUrl } : null,
    currentRecord: c.records.length > 0 ? Tv(c.records[0]) : null,
    recentResults: c.records.map(zv),
    // COMPLETED/STOPPED（面板侧显示为 CANCELLED）不能落回 'START'：那会让已经跑完的
    // 任务重新显示「下一步：填写条件并开始」，和进度条 100%、计数已完成互相矛盾。
    // RESULTS_CONTEXT 是 view-model.ts 里已有的「查看采集结果」文案，直接复用。
    safeNextStep: c.status === "BLOCKED" ? "USER_REVIEW" : c.status === "RUNNING" ? "CONTINUE" : c.status === "COMPLETED" || c.status === "STOPPED" ? "RESULTS_CONTEXT" : "START"
  };
}
function Av(c) {
  return c.records.find((E) => E.profileUrl === c.currentProfileUrl)?.fullName ?? null;
}
function Tv(c) {
  return {
    fullName: c.fullName ?? null,
    title: c.currentTitle ?? null,
    companyName: c.currentCompany ?? null,
    linkedinUrl: c.profileUrl,
    sourceUrl: c.profileUrl,
    collectedAt: c.collectedAt ?? null
  };
}
function zv(c) {
  return {
    recordId: c.profileUrl,
    fullName: c.fullName ?? null,
    title: c.currentTitle ?? null,
    companyName: c.currentCompany ?? null,
    linkedinUrl: c.profileUrl,
    sourceUrl: c.profileUrl,
    collectedAt: c.collectedAt ?? null,
    status: c.presentConfirmed ? "在职已确认" : "已保存"
  };
}
function Lt(c) {
  return c !== null && typeof c == "object" && !Array.isArray(c);
}
function El(c) {
  return typeof c == "string" && c.trim() !== "" ? c : null;
}
function Dt(c) {
  return typeof c == "number" && Number.isFinite(c) && c >= 0 ? c : 0;
}
const Mf = "aivoyaDetailPanelCollapsed";
function Wd(c) {
  return c.chrome?.storage?.local ?? null;
}
let $d = !1;
async function Nv(c = globalThis) {
  const p = Wd(c);
  if (!p) return $d;
  try {
    const s = (await p.get(Mf))?.[Mf];
    return typeof s == "boolean" ? s : !1;
  } catch {
    return !1;
  }
}
async function _v(c, p = globalThis) {
  const E = Wd(p);
  if (!E) {
    $d = c;
    return;
  }
  try {
    await E.set({ [Mf]: c });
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
function Dv(c = globalThis) {
  const p = c.AivoyaAuthState;
  if (!p || typeof p.observe != "function") return { status: "UNKNOWN", profileUrl: null };
  try {
    return p.observe(c.document, c.location.href, null);
  } catch {
    return { status: "UNKNOWN", profileUrl: null };
  }
}
function Mv(c, p) {
  const s = c.status === "AUTHENTICATED" && c.account ? c.account : null;
  return {
    runtime: {
      schemaVersion: 3,
      updatedAt: p,
      executionMode: "BROWSER_BRIDGE",
      browser: {
        status: Ov[c.status],
        currentUrl: c.profileUrl,
        needsHuman: c.status === "SECURITY_CHECK"
      },
      account: s ? {
        fullName: Fa(s.fullName),
        headline: Fa(s.headline),
        title: Fa(s.title),
        companyName: Fa(s.companyName),
        location: Fa(s.location),
        profileUrl: c.profileUrl,
        sourceUrl: c.profileUrl,
        observedAt: p,
        avatarUrl: Fa(s.avatarUrl),
        avatarAvailable: Fa(s.avatarUrl) !== null,
        avatarContentType: null
      } : null,
      browserBridge: {
        status: Uv[c.status],
        paired: !0,
        profileUrl: c.profileUrl,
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
function Fa(c) {
  return typeof c == "string" && c.trim() !== "" ? c.trim() : null;
}
const Rv = 3e3, Vd = {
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
function jv(c = window) {
  try {
    const p = new URL(c.location.href);
    if (!/^\/search\/results\/people\/?/u.test(p.pathname)) return null;
    const E = [], s = p.searchParams.get("keywords");
    s && E.push(`关键词「${s}」`);
    const R = p.searchParams.get("title");
    R && E.push(`职位「${R}」`);
    const j = p.searchParams.get("geoUrn") ?? p.searchParams.get("location");
    return j && E.push(`地区「${j}」`), E.length > 0 ? E.join(" · ") : "当前候选列表页（未识别到具体关键词）";
  } catch {
    return null;
  }
}
function Hv({
  onDetailCollapsedChange: c,
  observe: p = Dv,
  observeAsync: E,
  recheckIntervalMs: s = Rv,
  collector: R,
  pollIntervalMs: j = 1e3,
  detailCollapsed: L,
  forceDetailCollapsed: ll = !1,
  onPopout: U,
  onRetract: T
}) {
  const [Z, H] = nl.useState(() => E ? { status: "UNKNOWN", profileUrl: null } : p()), [hl, Yl] = nl.useState(() => (/* @__PURE__ */ new Date()).toISOString()), [_l, ul] = nl.useState(null), [ft, Ml] = nl.useState(!1), sl = ll || (L ?? ft);
  nl.useEffect(() => {
    if (L !== void 0) return;
    let b = !0;
    return Nv().then((_) => {
      b && Ml(_);
    }), () => {
      b = !1;
    };
  }, [L]);
  const Vl = nl.useCallback(() => {
    const b = !sl;
    c?.(b), L === void 0 && (Ml(b), _v(b));
  }, [sl, c, L]), zl = nl.useCallback(() => {
    if (E) {
      E().then((b) => {
        H(b), Yl((/* @__PURE__ */ new Date()).toISOString());
      });
      return;
    }
    H(p()), Yl((/* @__PURE__ */ new Date()).toISOString());
  }, [p, E]);
  nl.useEffect(() => {
    zl();
  }, [zl]), nl.useEffect(() => {
    const b = window.setInterval(zl, s);
    return () => window.clearInterval(b);
  }, [zl, s]), nl.useEffect(() => {
    const b = () => zl();
    return window.addEventListener("aivoya:route-change", b), () => window.removeEventListener("aivoya:route-change", b);
  }, [zl]);
  const P = nl.useMemo(() => {
    if (R !== void 0) return R;
    const b = yv();
    return b ? gv(b) : null;
  }, [R]), { state: G, apply: Ol } = bv(P, j), lt = nl.useMemo(() => P ? {
    canStart: G.status !== "RUNNING" && G.status !== "PAUSED",
    canPause: G.status === "RUNNING",
    canResume: G.status === "PAUSED",
    canStop: G.status === "RUNNING" || G.status === "PAUSED",
    onStart: (b, _) => {
      const q = _.trim();
      return ul(q ? `关键词「${q}」（自动搜索）` : jv()), P.start(b, q).then(Ol);
    },
    onPause: () => P.pause().then(Ol),
    onResume: () => P.resume().then(Ol),
    onStop: () => P.stop().then(Ol)
  } : null, [P, G.status, Ol]), $l = Mv(Z, hl), Ll = {
    ...$l.runtime,
    ...xv(G)
  }, Nl = { ...$l, runtime: Ll }, bt = Jd(Ll, { hasController: !1 }), st = qv(G) ?? _l, xl = /* @__PURE__ */ h.jsxs("div", { className: "panel-brand", children: [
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
      !sl && /* @__PURE__ */ h.jsx(
        "button",
        {
          type: "button",
          className: "panel-collapse-button",
          onClick: Vl,
          title: "折叠详情面板",
          "aria-label": "折叠详情面板",
          "aria-expanded": !sl,
          children: /* @__PURE__ */ h.jsx(Qm, { size: 14 })
        }
      )
    ] })
  ] });
  return /* @__PURE__ */ h.jsxs("div", { className: "panel-shell", children: [
    /* @__PURE__ */ h.jsx("div", { className: "panel-topbar", children: xl }),
    /* @__PURE__ */ h.jsxs("div", { className: "panel-content-row", children: [
      sl && /* @__PURE__ */ h.jsxs(
        "button",
        {
          type: "button",
          className: "panel-handle",
          onClick: Vl,
          title: "展开详情面板",
          "aria-label": "展开详情面板",
          children: [
            /* @__PURE__ */ h.jsx(Zm, { size: 18 }),
            /* @__PURE__ */ h.jsxs("span", { className: "panel-handle-label", "aria-hidden": "true", children: [
              "展",
              /* @__PURE__ */ h.jsx("br", {}),
              "开"
            ] })
          ]
        }
      ),
      /* @__PURE__ */ h.jsx("div", { className: `panel-detail${sl ? " is-collapsed" : ""}`, "aria-hidden": sl, inert: sl, children: Z.status === "AUTHENTICATED" ? /* @__PURE__ */ h.jsx(
        rv,
        {
          state: Nl,
          view: bt,
          controller: null,
          liveControls: lt,
          liveLog: G.log,
          statusLabelOverride: P ? Ev(G.status) : null,
          eyebrow: "领英 · 浏览器扩展",
          showFocusControls: !1,
          roundSearchLabel: st,
          readonlyNote: "采集控制器尚未接入；当前面板只读取本页公开信息，不执行任何操作。",
          avatarSrc: (b) => b.avatarUrl
        }
      ) : /* @__PURE__ */ h.jsx(
        hv,
        {
          bridge: bt.bridge,
          copy: Vd[Z.status] ?? Vd.UNKNOWN,
          statusLabel: Cv[Z.status],
          eyebrow: "领英 · 浏览器扩展",
          unavailableNote: "扩展不会代替你输入账号、点击登录或处理验证码。"
        }
      ) })
    ] })
  ] });
}
function qv(c) {
  if (!c.searchIntent && c.searchRounds.length === 0) return null;
  const p = c.searchRounds.filter((j) => j.query).map((j) => `「${j.query}」读到 ${j.cardsRead} 张卡 · 采到 ${j.collected} 个`), E = c.searchIntent?.activeSources ?? [], s = E.length > 0 ? `检索扩展 ${c.searchIntent?.activeSourceCount ?? E.length} 路（${E.join("、")}）` : null, R = c.searchIntent?.degraded ? "模型变体未生效，原词与真实结果反馈继续" : null;
  return [...s ? [s] : [], ...R ? [R] : [], ...p].join("；") || null;
}
const Bv = ':host{--background: 40 23% 94%;--foreground: 0 0% 9%;--primary: 205 90% 40%;--secondary: 40 23% 94%;--muted-foreground: 0 0% 40%;--border: 0 0% 0%;--ring: 205 90% 40%;--radius: .5rem;--sand-50: #f4f2ee;--sand-100: rgba(0, 0, 0, .06);--sand-200: rgba(0, 0, 0, .08);--sand-300: rgba(0, 0, 0, .15);--sand-600: rgba(0, 0, 0, .6);--sand-700: rgba(0, 0, 0, .75);--sand-800: rgba(0, 0, 0, .9);--pine-950: #004182;--pine-900: #004182;--pine-800: rgba(0, 0, 0, .9);--pine-700: #0a66c2;--pine-600: #0a66c2;--pine-100: #e5f0fb;--pine-50: #f0f7fd;--amber-500: #d98e2b;--amber-100: #fff4df;--amber-700: #79500f;--red-100: #fbefed;--red-700: #8b2f28;--font-display: -apple-system, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;--font-sans: -apple-system, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;--font-mono: "IBM Plex Mono", ui-monospace, monospace;all:initial;display:block;font-family:var(--font-sans);font-size:14px;line-height:normal;color:var(--sand-800);text-align:left;direction:ltr}*,*:before,*:after{box-sizing:border-box}button,input,select,textarea{font:inherit;color:inherit;margin:0}button{cursor:pointer}button:disabled{cursor:default}button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid rgba(217,142,43,.6);outline-offset:2px}h1,h2,p,ol,ul{margin:0}img{max-width:100%}.panel-shell{display:flex;flex-direction:column;width:100%;height:100%;overflow:hidden;background:var(--sand-50)}.panel-topbar{flex:0 0 var(--aivoya-linkedin-topbar-height, 52px);display:flex;align-items:center;min-height:var(--aivoya-linkedin-topbar-height, 52px);padding:0 16px;border-bottom:1px solid rgba(0,0,0,.08);background:#fff}.panel-topbar:empty{display:none}.panel-content-row{display:flex;flex:1 1 auto;min-height:0;overflow:hidden}.panel-handle{flex:0 0 auto;align-self:center;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;width:26px;height:68px;min-height:64px;margin:0 auto;padding:0;border:1px solid var(--sand-200);border-radius:10px;color:var(--pine-700);background:#fff;box-shadow:0 1px 4px #0000001f}.panel-handle:hover{color:var(--pine-950);background:var(--pine-50);box-shadow:0 2px 7px #0000002e}.panel-handle-label{margin-top:1px;color:var(--pine-700);font:600 9px/1.25 var(--font-mono);letter-spacing:.01em;text-align:center}.panel-handle:hover .panel-handle-label{color:var(--pine-950)}.panel-detail{flex:1 1 auto;min-width:0;overflow:hidden;transition:flex-basis .15s ease,opacity .15s ease}.panel-detail.is-collapsed{flex:0 0 0;width:0;opacity:0;pointer-events:none}.guided-panel{display:grid;grid-template-rows:auto minmax(0,1fr);min-width:0;height:100%;background:transparent}.panel-header{display:flex;flex-direction:column;gap:10px;padding:16px 24px;border-bottom:1px solid var(--sand-200);background:var(--sand-50)}.panel-header-title-row{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;min-width:0}.panel-header-title-row>div{min-width:0;overflow:hidden}.eyebrow{display:block;overflow:hidden;color:var(--sand-600);font:600 10px var(--font-mono);letter-spacing:.12em;text-overflow:ellipsis;white-space:nowrap}.panel-header h1{margin-top:5px;overflow:hidden;color:var(--sand-800);font:700 20px var(--font-display);letter-spacing:-.01em;text-overflow:ellipsis;white-space:nowrap}.collection-status{flex:0 0 auto;padding:4px 10px;border:1px solid var(--sand-200);border-radius:999px;color:var(--pine-700);background:var(--pine-50);font-size:11px;white-space:nowrap;cursor:default}.collection-status.is-done{color:var(--pine-950);background:var(--pine-100);border-color:var(--pine-600);font-weight:650}.header-actions{display:flex;align-items:center;gap:7px}.focus-login,.focus-exit{padding:5px 8px;border:1px solid var(--pine-700);border-radius:999px;color:var(--pine-700);background:#fff;font-size:10px;font-weight:650;white-space:nowrap}.focus-login:hover,.focus-exit:hover{background:#0a66c214}.focus-exit{color:var(--red-700);border-color:var(--red-700)}.focus-exit:hover{background:var(--red-100)}.panel-brand{display:flex;align-items:center;gap:8px;width:100%}.panel-brand-mark{flex:0 0 auto;display:grid;place-items:center;width:26px;height:26px;border-radius:8px;color:var(--pine-950);background:var(--amber-500);font:800 13px var(--font-display)}.panel-brand-name{flex:0 0 auto;color:var(--pine-700);font:700 12px var(--font-display);letter-spacing:.02em}.panel-header-actions{flex:1 1 auto;min-width:0;margin-left:auto;display:flex;align-items:center;justify-content:flex-end;gap:6px}.panel-popout-button{flex:0 0 auto;display:grid;place-items:center;width:26px;height:26px;border:1px solid var(--sand-300);border-radius:7px;color:var(--pine-700);background:#fff}.panel-popout-button:hover{background:var(--pine-50)}.panel-collapse-button{flex:0 0 auto;display:grid;place-items:center;width:26px;height:26px;border:1px solid var(--sand-300);border-radius:7px;color:var(--pine-700);background:#fff}.panel-collapse-button:hover{background:var(--pine-50)}.collection-panel-body{min-height:0;overflow:auto;padding:22px 24px 24px}.collection-card{margin-bottom:8px;border:1px solid var(--sand-200);border-radius:8px;background:#fff}.collection-card:last-child{margin-bottom:0}.collection-card-heading{display:flex;align-items:center;gap:7px;color:var(--pine-700);font-size:11px;font-weight:650;letter-spacing:.02em}.task-card{padding:16px}.task-card h2,.account-card h2,.recent-card h2{margin-top:7px;color:var(--sand-800);font:650 16px var(--font-display)}.task-card p{margin-top:5px;color:var(--sand-600);font-size:12px}progress{width:100%;height:6px;margin:14px 0 7px;border:0;border-radius:99px;overflow:hidden;background:var(--sand-200);-moz-appearance:none;appearance:none;-webkit-appearance:none}progress::-webkit-progress-bar{background:var(--sand-200)}progress::-webkit-progress-value{border-radius:99px;background:var(--pine-600)}.progress-meta{display:flex;justify-content:space-between;color:var(--sand-600);font:11px var(--font-mono)}.summary-grid{display:grid;grid-template-columns:repeat(3,1fr);margin-top:13px;border-top:1px solid var(--sand-200)}.summary-grid div{display:flex;flex-direction:column;gap:3px;padding:10px 8px 0}.summary-grid div:first-child{padding-left:0}.summary-grid div:last-child{padding-right:0}.summary-grid div+div{border-left:1px solid var(--sand-200)}.summary-grid strong{color:var(--pine-800);font:700 18px var(--font-display)}.summary-grid span{color:var(--sand-600);font-size:10px}.account-card{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr);gap:11px;align-items:start;padding:14px 15px}.account-avatar-fallback{display:grid;place-items:center;width:42px;height:42px;border:1px solid var(--pine-100);border-radius:10px;color:var(--pine-600);background:var(--pine-50)}.account-avatar{display:block;width:42px;height:42px;border:1px solid var(--sand-200);border-radius:10px;-o-object-fit:cover;object-fit:cover;background:var(--sand-100)}.account-copy{min-width:0;padding-right:50px}.account-copy h2{margin-top:5px;font-size:14px}.account-copy p{margin-top:3px;overflow:hidden;color:var(--sand-600);font-size:11px;line-height:1.45;text-overflow:ellipsis;white-space:nowrap}.account-observed{display:block;margin-top:5px;color:#00000073;font-size:10px}.browser-state{position:absolute;top:13px;right:13px;padding:3px 8px;border:1px solid var(--sand-200);border-radius:999px;color:var(--sand-600);background:var(--sand-100);font-size:10px;white-space:nowrap}.human-alert{position:absolute;right:13px;bottom:11px;display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border:1px solid #ecd3a8;border-radius:999px;color:var(--amber-700);background:var(--amber-100);font-size:10px}.fields-card{overflow:hidden}.section-heading.compact{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:14px 15px 12px}.section-heading h2{margin-top:5px;color:var(--sand-800);font:650 15px var(--font-display)}.field-note{color:var(--sand-600);font-size:10px;white-space:nowrap}.field-list,.recent-results{border-top:1px solid var(--sand-200)}.field-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;padding:10px 15px;border-bottom:1px solid var(--sand-100)}.field-row:last-child{border-bottom:0}.field-content{min-width:0}.field-name{display:block;margin-bottom:3px;color:var(--sand-600);font-size:10px}.field-content strong{display:block;overflow:hidden;color:var(--sand-800);font-size:12px;font-weight:600;text-overflow:ellipsis;white-space:nowrap}.field-content strong.muted{color:#00000059;font-weight:500}.field-meta{display:flex;flex-direction:column;align-items:flex-end;gap:4px}.field-meta small{max-width:110px;overflow:hidden;color:var(--sand-600);font-size:9px;text-overflow:ellipsis;white-space:nowrap}.field-status,.result-status{display:inline-flex;align-items:center;min-height:21px;padding:3px 7px;border:1px solid var(--sand-200);border-radius:999px;color:var(--sand-600);background:var(--sand-50);font-size:10px;white-space:nowrap}.recent-card{overflow:hidden}.view-all-button{padding:4px 9px;border:1px solid var(--pine-700);border-radius:999px;color:var(--pine-700);background:#fff;font-size:10px;font-weight:650;white-space:nowrap}.view-all-button:hover{background:#0a66c214}.empty-state{padding:18px 15px;color:var(--sand-600);font-size:11px;line-height:1.65}.result-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 15px;border-bottom:1px solid var(--sand-100)}.result-row:last-child{border-bottom:0}.result-row div{min-width:0}.result-row strong,.result-row span{display:block}.result-row strong{overflow:hidden;font-size:12px;text-overflow:ellipsis;white-space:nowrap}.result-row div span{margin-top:3px;color:var(--sand-600);font-size:10px}.collection-form{display:grid;gap:11px}.collection-field{display:grid;gap:6px;color:var(--sand-700);font-size:11px;font-weight:650}.collection-field input,.collection-field select{width:100%;height:34px;padding:0 9px;border:1px solid var(--sand-300);border-radius:8px;color:var(--sand-800);background:var(--sand-50);font-size:12px;font-weight:400}.collection-field input:focus,.collection-field select:focus{border-color:var(--pine-600);outline:2px solid rgba(10,102,194,.15)}.collection-field-row{display:grid;grid-template-columns:1fr 1fr;gap:9px}.scope-fieldset{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin:0;padding:9px;border:1px solid var(--sand-200);border-radius:8px;color:var(--sand-700);font-size:11px}.scope-fieldset legend{padding:0 4px;color:var(--sand-600);font-size:10px}.scope-fieldset label{display:flex;align-items:center;gap:5px}.scope-fieldset input{accent-color:var(--pine-600)}.scope-fieldset label.scope-option-disabled{color:var(--sand-600)}.scope-full-note{grid-column:1 / -1;margin:0;color:var(--sand-700);font-size:11px;font-weight:400;line-height:1.6}.scope-option-badge{padding:1px 5px;border-radius:999px;color:var(--amber-700);background:var(--amber-100);font-size:9px;font-weight:650;white-space:nowrap}.round-search-label{margin-top:6px;color:var(--sand-600);font-size:10px;line-height:1.5}.start-collection-button{min-height:36px;border:0;border-radius:999px;color:#fff;background:var(--pine-600);font-size:13px;font-weight:600}.start-collection-button:hover:not(:disabled){background:#004182}.start-collection-button:disabled{opacity:.45}.readonly-note,.control-hint{color:var(--sand-600);font-size:10px;line-height:1.5}.focus-note{margin-bottom:12px;padding:10px 11px;border:1px solid var(--sand-200);border-radius:8px;color:var(--sand-600);background:var(--amber-100);font-size:10px;line-height:1.55}.task-status-card{padding:15px}.task-status-card h2{margin-top:7px;color:var(--sand-800);font:650 16px var(--font-display)}.current-action{margin-top:5px;color:var(--pine-700);font-size:11px}.safe-next-step{margin-top:5px;color:var(--sand-600);font-size:10px}.blocked-reason{margin-top:10px;padding:8px 9px;border-radius:8px;color:var(--red-700);background:var(--red-100);font-size:11px;line-height:1.5}.controls-card{padding:12px 15px}.control-row{display:grid;gap:7px}.control-row button{min-height:31px;padding:5px 9px;border:1px solid var(--pine-700);border-radius:999px;color:var(--pine-700);background:#fff;font-size:11px;font-weight:650}.control-row button:hover:not(:disabled){background:#0a66c214}.control-row button:disabled{opacity:.42}.control-row .danger-control{color:var(--red-700);border-color:var(--red-700)}.control-row .danger-control:hover:not(:disabled){background:var(--red-100)}.control-hint{margin-top:8px}.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}.login-assistant-body{display:flex;min-height:0}.login-assistant-card{width:100%;padding:22px 18px}.login-assistant-card h2{margin-top:14px;color:var(--sand-800);font:650 20px var(--font-display)}.login-assistant-card>p{margin-top:9px;color:var(--sand-600);font-size:12px;line-height:1.65}.login-steps{display:grid;gap:10px;margin:22px 0;padding-left:22px;color:var(--sand-700);font-size:12px;line-height:1.55}.secondary-browser-button{width:100%;margin-top:9px;padding:10px 12px;border:1px solid var(--pine-700);border-radius:999px;color:var(--pine-700);background:#fff;font-size:12px;font-weight:650}.secondary-browser-button:hover:not(:disabled){background:#0a66c214}.secondary-browser-button:disabled{opacity:.45}@media(prefers-reduced-motion:reduce){*,*:before,*:after{transition-duration:.01ms!important}}.execution-log{border-top:1px solid var(--sand-200);max-height:208px;overflow-y:auto}.log-row{display:grid;grid-template-columns:58px 1fr auto;align-items:baseline;gap:8px;padding:7px 15px;border-bottom:1px solid var(--sand-100)}.log-row:last-child{border-bottom:0}.log-time{color:var(--sand-600);font-size:10px;font-variant-numeric:tabular-nums}.log-note{min-width:0;overflow:hidden;font-size:11px;line-height:1.5;text-overflow:ellipsis;white-space:nowrap}.log-status{color:var(--sand-600);font-size:10px;white-space:nowrap}', Yv = ["AUTHENTICATED", "LOGIN_REQUIRED", "SECURITY_CHECK", "UNKNOWN"];
function Lv(c) {
  return typeof c == "string" && Yv.includes(c);
}
function Gv(c) {
  if (typeof c != "object" || c === null) return !1;
  const p = c;
  return !(!Lv(p.status) || p.profileUrl !== null && typeof p.profileUrl != "string");
}
function Fd(c = globalThis) {
  const p = c.chrome;
  return p?.tabs ? p : null;
}
function Xv(c = globalThis) {
  return c.chrome?.runtime ?? null;
}
const Qv = "AIVOYA_PANEL_RETRACT";
function Vv(c = globalThis) {
  Xv(c)?.sendMessage({ type: Qv })?.catch?.(() => {
  });
}
const Xn = { status: "UNKNOWN", profileUrl: null };
async function Zv(c = globalThis) {
  const p = Fd(c);
  if (!p) return Xn;
  let E;
  try {
    const [s] = await p.tabs.query({ active: !0, currentWindow: !0 });
    if (E = s?.url?.startsWith("https://www.linkedin.com/") ? s : void 0, !E) {
      const [R] = await p.tabs.query({ url: "https://www.linkedin.com/*" });
      E = R;
    }
  } catch {
    return Xn;
  }
  if (!E?.id) return Xn;
  try {
    const s = await p.tabs.sendMessage(E.id, { type: "AIVOYA_AUTH_STATE_READ" });
    return Gv(s) ? s : Xn;
  } catch {
    return Xn;
  }
}
function Kv() {
  const c = document.getElementById("root");
  if (!c) return;
  const p = document.createElement("div");
  p.style.cssText = "position:fixed;inset:0;width:100%;height:100%", c.appendChild(p);
  const E = p.attachShadow({ mode: "open" }), s = document.createElement("style");
  s.textContent = Bv;
  const R = document.createElement("div");
  R.id = "aivoya-sidepanel-root", R.style.height = "100%", E.append(s, R), Nm.createRoot(R).render(/* @__PURE__ */ h.jsx(
    Hv,
    {
      observeAsync: () => Zv(),
      onRetract: () => Vv(),
      detailCollapsed: !1
    }
  ));
}
function wv() {
  const c = Fd();
  c && (c.tabs.onActivated.addListener(() => {
    window.dispatchEvent(new CustomEvent("aivoya:route-change"));
  }), c.tabs.onUpdated.addListener((p, E) => {
    E.status === "complete" && window.dispatchEvent(new CustomEvent("aivoya:route-change"));
  }));
}
async function Jv() {
  Kv(), wv();
}
Jv();
export {
  Zv as observeActiveLinkedInTab
};
