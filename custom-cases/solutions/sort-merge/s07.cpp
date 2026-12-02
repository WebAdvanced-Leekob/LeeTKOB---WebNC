#include <iostream>
#include <vector>

struct Sort {
    static void merge(std::vector<int>& a, int l, int m, int r) {
        std::vector<int> tmp;
        int i = l, j = m + 1;
        while (i <= m && j <= r) {
            if (a[i] <= a[j]) tmp.push_back(a[i++]);
            else tmp.push_back(a[j++]);
        }
        while (i <= m) tmp.push_back(a[i++]);
        while (j <= r) tmp.push_back(a[j++]);
        for (int k = 0; k < static_cast<int>(tmp.size()); ++k) {
            a[l + k] = tmp[k];
        }
    }

    static void sort(std::vector<int>& a, int l, int r) {
        if (l >= r) return;
        int m = l + (r - l) / 2;
        sort(a, l, m);
        sort(a, m + 1, r);
        merge(a, l, m, r);
    }
};

int main() {
    int n;
    if (!(std::cin >> n)) return 0;
    std::vector<int> a(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    Sort::sort(a, 0, n - 1);
    for (int i = 0; i < n; ++i) {
        std::cout << a[i] << (i + 1 == n ? "" : " ");
    }
    std::cout << "\n";
    return 0;
}
