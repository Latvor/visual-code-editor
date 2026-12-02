from inventory.model import Item
from inventory.pricing import apply_discount, price_per_unit


def test_unit_price_applies_the_highest_tier_reached():
    item = Item("sku-1", "Bracket", 12.0)
    assert price_per_unit(item, [(0, 1.5), (10, 1.3)]) == 15.6


def test_apply_discount_takes_the_rate_off():
    assert apply_discount(100.0, 0.25) == 75.0
