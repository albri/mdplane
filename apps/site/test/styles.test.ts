import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

// Every page loads every stylesheet, so a class that two of them style gets both styles.
test('no two parts of the site style the same class', () => {
  const owners = new Map<string, Set<string>>()
  for (const name of ['app', 'chrome', 'dialog', 'landing', 'reader']) {
    const css = readFileSync(new URL(`../src/styles/${name}.css`, import.meta.url), 'utf8')
    const rules = css.replaceAll(/\/\*.*?\*\//gs, '').matchAll(/([^{};]+)\{/g)
    for (const [, selectors = ''] of rules) {
      for (const [, className = ''] of selectors.matchAll(/(?:^|,)\s*\.([\w-]+)/g)) {
        owners.set(className, (owners.get(className) ?? new Set()).add(name))
      }
    }
  }
  expect(owners.size).toBeGreaterThan(100)
  expect([...owners].filter(([, names]) => names.size > 1)).toEqual([])
})
