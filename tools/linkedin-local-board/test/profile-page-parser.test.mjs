import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import test from 'node:test';

import {
  extractAccountProfileFromDocument,
  extractOwnProfileUrlFromDocument,
} from '../profile-page-parser.mjs';

test('从当前用户资料页提取基础账号声明', () => {
  const dom = new JSDOM(`
    <main>
      <h1>Sample Person</h1>
      <div class="text-body-medium break-words">Product Manager at Example Manufacturing</div>
      <span class="text-body-small inline t-black--light break-words">Hong Kong SAR</span>
      <img class="pv-top-card-profile-picture__image--show" src="https://media.licdn.com/avatar.jpg">
      <section>
        <div id="experience"></div>
        <ul><li>
          <span aria-hidden="true">Product Manager</span>
          <span aria-hidden="true">Example Manufacturing · Full-time</span>
          <span aria-hidden="true">2025 - Present</span>
        </li></ul>
      </section>
    </main>
  `);

  assert.deepEqual(extractAccountProfileFromDocument(
    dom.window.document,
    'https://www.linkedin.com/in/sample-person/details/experience/',
  ), {
    profileUrl: 'https://www.linkedin.com/in/sample-person/',
    fullName: 'Sample Person',
    headline: 'Product Manager at Example Manufacturing',
    title: 'Product Manager',
    companyName: 'Example Manufacturing',
    location: 'Hong Kong SAR',
    avatarUrl: 'https://media.licdn.com/avatar.jpg',
  });
});

test('没有姓名或个人主页时拒绝生成账号资料', () => {
  const dom = new JSDOM('<main><h1></h1></main>');
  assert.equal(extractAccountProfileFromDocument(dom.window.document, 'https://www.linkedin.com/feed/'), null);
});

test('经历没有明确当前任职声明时不把历史职位当成现职', () => {
  const dom = new JSDOM(`
    <main>
      <h1>Example Person</h1>
      <div class="text-body-medium break-words">Manufacturing Professional</div>
      <section>
        <div id="experience"></div>
        <ul><li>
          <span aria-hidden="true">Former Manager</span>
          <span aria-hidden="true">Old Company · Full-time</span>
          <span aria-hidden="true">2020 - 2024</span>
        </li></ul>
      </section>
    </main>
  `);
  const result = extractAccountProfileFromDocument(
    dom.window.document,
    'https://www.linkedin.com/in/example-person/',
  );
  assert.equal(result.title, null);
  assert.equal(result.companyName, null);
});

test('从已登录首页的本人资料卡动态取得账号主页', () => {
  const dom = new JSDOM(`
    <aside class="feed-identity-module">
      <a href="https://www.linkedin.com/in/sample-person/">
        <img alt="Sample Person">
        <span>Sample Person</span>
      </a>
    </aside>
    <main>
      <a href="https://www.linkedin.com/in/another-person/">
        <img alt="推荐联系人">
      </a>
    </main>
  `);
  assert.equal(
    extractOwnProfileUrlFromDocument(dom.window.document),
    'https://www.linkedin.com/in/sample-person/',
  );
});

test('兼容 LinkedIn 新版 H2 与可见文本资料页结构', () => {
  const dom = new JSDOM(`
    <title>Sample Person | LinkedIn</title>
    <main>
      <h2>0 notifications</h2>
      <h2>Sample Person</h2>
      <img alt="" src="https://media.licdn.com/dms/image/profile-displayphoto-scale_100_100/avatar-new.jpg">
      <div>
        Sample Person<br>
        Product Manager at Example Manufacturing<br>
        Example Manufacturing<br>
        HONG KONG SAR, China<br>
        ·<br>
        Contact info
      </div>
    </main>
  `);
  assert.deepEqual(extractAccountProfileFromDocument(
    dom.window.document,
    'https://www.linkedin.com/in/sample-person-new/',
  ), {
    profileUrl: 'https://www.linkedin.com/in/sample-person-new/',
    fullName: 'Sample Person',
    headline: 'Product Manager at Example Manufacturing',
    title: null,
    companyName: 'Example Manufacturing',
    location: 'HONG KONG SAR, China',
    avatarUrl: 'https://media.licdn.com/dms/image/profile-displayphoto-scale_100_100/avatar-new.jpg',
  });
});
