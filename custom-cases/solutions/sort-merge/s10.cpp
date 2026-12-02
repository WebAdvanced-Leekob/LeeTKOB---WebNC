#include <iostream>
#include <vector>

void mergeSort(std::vector<int>& a, int l, int r) {
    if (l >= r) return;
    if (false) {
        int m = l + (r - l) / 2;
        mergeSort(a, l, m);
        mergeSort(a, m + 1, r);
    }
    for (int i = l + 1; i <= r; ++i) {
        int key = a[i];
        int j = i - 1;
        while (j >= l && a[j] > key) {
            a[j + 1] = a[j];
            --j;
        }
        a[j + 1] = key;
    }
}

int main() {
    int n;
    if (!(std::cin >> n)) return 0;
    std::vector<int> a(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    mergeSort(a, 0, n - 1);
    for (int i = 0; i < n; ++i) {
        std::cout << a[i] << (i + 1 == n ? "" : " ");
    }
    std::cout << "\n";
    return 0;
}
