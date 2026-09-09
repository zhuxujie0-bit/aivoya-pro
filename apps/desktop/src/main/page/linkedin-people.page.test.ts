import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { buildInjectable, type PageScript } from './injectable.js'
import { type LinkedInPeopleResult, linkedInPeopleScript } from './linkedin-people.page.js'

// 走注入链路执行（而不是直接调函数），和 page-scripts.test.ts 同样的理由：
// 只有 buildInjectable + new Function 才能暴露「符号没被一起注入」这类真机才炸的问题。
function runPeople(dom: JSDOM): LinkedInPeopleResult {
  const source = buildInjectable(linkedInPeopleScript as PageScript<LinkedInPeopleResult>)
  return new Function('document', `return ${source}`)(dom.window.document) as LinkedInPeopleResult
}

const LOGGED_IN_PEOPLE = `<!DOCTYPE html><html><head><title>People</title></head><body>
  <nav><img class="global-nav__me-photo" src="x" /></nav>
  <ul>
    <li class="org-people-profile-card">
      <a href="https://www.linkedin.com/in/john-smith-123/?trk=org-people">
        <div class="org-people-profile-card__profile-title">John Smith</div>
      </a>
      <div class="org-people-profile-card__profile-info">Purchasing Manager at Acme</div>
    </li>
    <li class="org-people-profile-card">
      <a href="https://www.linkedin.com/in/maria-garcia/">
        <div class="org-people-profile-card__profile-title">María García</div>
      </a>
      <div class="org-people-profile-card__profile-info">Sales Manager, EMEA</div>
    </li>
    <li class="org-people-profile-card">
      <a href="https://www.linkedin.com/in/anon/">
        <div class="org-people-profile-card__profile-title">LinkedIn Member</div>
      </a>
      <div class="org-people-profile-card__profile-info">Software Engineer</div>
    </li>
  </ul>
</body></html>`

const AUTHWALL = `<!DOCTYPE html><html><head><title>Sign In</title></head><body>
  <form class="login__form"><input id="session_key" name="session_key" /></form>
</body></html>`

describe('snapshotLinkedInPeople', () => {
  it('已登录时抽出员工姓名/职位/主页链接，并跳过 LinkedIn Member', () => {
    const result = runPeople(new JSDOM(LOGGED_IN_PEOPLE, { url: 'https://www.linkedin.com/company/acme/people/' }))
    expect(result.loggedIn).toBe(true)
    expect(result.challenge).toBe(false)
    expect(result.people).toEqual([
      { name: 'John Smith', title: 'Purchasing Manager at Acme', profileUrl: 'https://www.linkedin.com/in/john-smith-123/' },
      { name: 'María García', title: 'Sales Manager, EMEA', profileUrl: 'https://www.linkedin.com/in/maria-garcia/' },
    ])
  })

  it('未登录（authwall）时 loggedIn=false 且无人员', () => {
    const result = runPeople(new JSDOM(AUTHWALL, { url: 'https://www.linkedin.com/authwall?sessionRedirect=x' }))
    expect(result.loggedIn).toBe(false)
    expect(result.people).toEqual([])
  })
})
