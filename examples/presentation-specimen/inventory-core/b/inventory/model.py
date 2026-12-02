"""Items and the stock held of each."""

from inventory.storage import save_stock


class Item:
    """One stocked product."""

    def __init__(self, sku, name, unit_cost):
        self.sku = sku
        self.name = name
        self.unit_cost = unit_cost


class Stock:
    """Quantities on hand, keyed by SKU."""

    def __init__(self):
        self.items = {}
        self.counts = {}

    def reserve(self, sku, quantity):
        available = self.counts.get(sku, 0)
        return min(available, quantity)

    def add(self, item, quantity):
        self.items[item.sku] = item
        self.counts[item.sku] = self.counts.get(item.sku, 0) + quantity
        return self.counts[item.sku]

    def remove(self, sku, quantity):
        held = self.counts.get(sku, 0)
        if quantity > held:
            raise ValueError(f"only {held} of {sku} in stock")
        self.counts[sku] = held - quantity
        return self.counts[sku]

    def value_of(self, sku, tiers):
        from inventory.pricing import price_per_unit

        return price_per_unit(self.items[sku], tiers) * self.counts.get(sku, 0)

    def save(self, path):
        save_stock(self, path)
