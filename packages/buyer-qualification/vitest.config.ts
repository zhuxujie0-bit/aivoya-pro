import { defineConfig } from 'vitest/config'

// The only reason this file exists: `owner-parallel-lieying/` holds Owner's
// second Lieying implementation, kept for him to choose but not composed by
// anything and not compiled (it sits outside `src/`, which is what tsconfig
// includes). Vitest's default glob does not care about tsconfig, so it would
// pick those suites up and report them red forever — against an implementation
// nobody runs. A permanently failing suite is worse than no suite, because the
// next real regression lands in the noise and nobody looks.
//
// See owner-parallel-lieying/README.md for how to pick that side instead.
export default defineConfig({
  test: {
    exclude: ['**/node_modules/**', '**/dist/**', 'owner-parallel-lieying/**'],
  },
})
