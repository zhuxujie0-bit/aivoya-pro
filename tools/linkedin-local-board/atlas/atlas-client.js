/**
 * The only client-side behaviour on the atlas: run one fixture on demand.
 * Everything else is server-rendered, so the page is fully readable with
 * JavaScript disabled and identical under `curl`.
 */
(function () {
  var out = document.getElementById('fixture-out');
  if (!out) return;

  function render(payload) {
    var lines = [];
    lines.push(payload.operatorId + ' · ' + payload.fixture + ' · 期望 ' + (payload.outcome || '未标注'));
    lines.push('判定：' + payload.verdict + '（' + payload.kind + '）');
    lines.push('');
    payload.steps.forEach(function (step, index) {
      lines.push((index + 1) + '. [' + step.status + '] ' + step.name);
      if (step.detail) lines.push('   ' + step.detail);
    });
    lines.push('');
    lines.push(payload.disclaimer);
    lines.push('');
    lines.push('--- fixture 输入 ---');
    lines.push(JSON.stringify(payload.given, null, 2));
    lines.push('--- fixture 期望输出 ---');
    lines.push(JSON.stringify(payload.expect, null, 2));
    out.textContent = lines.join('\n');
  }

  document.querySelectorAll('.fixture-row button').forEach(function (button) {
    button.addEventListener('click', function () {
      var operatorId = button.getAttribute('data-operator');
      var fixture = button.getAttribute('data-fixture');
      var verdictSlot = document.querySelector('.fixture-verdict[data-for="' + operatorId + '::' + fixture + '"]');
      button.disabled = true;
      out.textContent = '正在执行 ' + operatorId + ' · ' + fixture + ' …';
      fetch('/api/fixture-run', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ operatorId: operatorId, fixture: fixture })
      }).then(function (response) {
        return response.json().then(function (body) { return { ok: response.ok, body: body }; });
      }).then(function (result) {
        button.disabled = false;
        if (!result.ok) {
          out.textContent = '执行失败：' + (result.body && result.body.error ? result.body.error : '未知错误');
          if (verdictSlot) verdictSlot.innerHTML = '<span class="tag no">执行失败</span>';
          return;
        }
        render(result.body);
        if (verdictSlot) {
          verdictSlot.innerHTML = result.body.verdict === 'PASS'
            ? '<span class="tag yes">PASS</span>'
            : '<span class="tag no">FAIL</span>';
        }
      }).catch(function (error) {
        button.disabled = false;
        out.textContent = '执行失败：' + error;
      });
    });
  });
})();
