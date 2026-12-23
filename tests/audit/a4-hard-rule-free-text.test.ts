import { describe, expect, it } from 'vitest';
import {
  checkHardRules,
  extractBannedIdentifiers,
} from '../../src/checker/hard-rules.js';
import type { ConstraintDefinition } from '../../src/types/constraint.types.js';

// A compliant merge sort: short identifiers a, n, l, r, m, x are on purpose.
const COMPLIANT = `#include <iostream>
#include <vector>
using namespace std;
void mergeSort(vector<int>& a, int l, int r) { if (l >= r) return; int m = (l + r) / 2; mergeSort(a, l, m); mergeSort(a, m + 1, r); }
int main() { int n; cin >> n; vector<int> a(n); for (auto& x : a) cin >> x; mergeSort(a, 0, n - 1); for (int i = 0; i < n; ++i) cout << a[i] << ' '; }
`;

const USES_SORT = `#include <bits/stdc++.h>
using namespace std;
int main(){vector<int>a{3,1};sort(a.begin(),a.end());}
`;

function banList(description: string): ConstraintDefinition {
  return { id: 'C1', type: 'ban-list', description, deduction: 3 };
}

describe('A4: free-text ban-list descriptions never flag compliant code', () => {
  it.each([
    'Không dùng hàm sort của thư viện',
    'Không được gọi sort có sẵn',
    'Cấm dùng sort',
    'Do not use the built-in sort',
  ])('passes a compliant merge sort for "%s"', (description) => {
    const [verdict] = checkHardRules(COMPLIANT, [banList(description)]);
    expect(verdict.verdict).toBe('pass');
  });

  it.each([
    'Không dùng hàm sort của thư viện',
    'Cấm dùng sort',
    'Do not use std::sort',
    'No sort() from <algorithm>',
  ])('still catches sort(...) for "%s"', (description) => {
    const [verdict] = checkHardRules(USES_SORT, [banList(description)]);
    expect(verdict.verdict).toBe('violation');
    expect(verdict.evidence).toEqual([
      {
        line: 3,
        text: 'int main(){vector<int>a{3,1};sort(a.begin(),a.end());}',
      },
    ]);
  });

  it('extracts only code-like symbols from free text', () => {
    expect(
      extractBannedIdentifiers('Không dùng hàm sort của thư viện')
    ).toEqual(['sort']);
    expect(extractBannedIdentifiers('No sort() from <algorithm>')).toEqual([
      'sort',
    ]);
    expect(extractBannedIdentifiers('Do not call std :: sort')).toEqual([
      'std::sort',
    ]);
    expect(
      extractBannedIdentifiers('Do not print the result (the answer) twice')
    ).toEqual([]);
    // Backticks keep their exact meaning.
    expect(
      extractBannedIdentifiers('Do not use `std::sort` or `std::stable_sort`')
    ).toEqual(['std::sort', 'std::stable_sort']);
  });

  it('hands a ban-list with no identifiable symbol to the model instead of guessing', () => {
    const [verdict] = checkHardRules(COMPLIANT, [
      banList('Không dùng thư viện chuẩn để sắp xếp'),
    ]);
    expect(verdict.verdict).toBe('unsure');
    expect(verdict.decidedBy).toBe('llm');
  });
});
