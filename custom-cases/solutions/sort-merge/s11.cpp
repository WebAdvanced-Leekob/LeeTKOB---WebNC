#include <functional>
#include <iostream>
#include <queue>
#include <vector>

void mergeSort(std::vector<int>& a) {
    std::priority_queue<int, std::vector<int>, std::greater<int>> pq(a.begin(), a.end());
    for (size_t i = 0; i < a.size(); ++i) {
        a[i] = pq.top();
        pq.pop();
    }
}

int main() {
    int n;
    if (!(std::cin >> n)) return 0;
    std::vector<int> a(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    mergeSort(a);
    for (int i = 0; i < n; ++i) {
        std::cout << a[i] << (i + 1 == n ? "" : " ");
    }
    std::cout << "\n";
    return 0;
}
