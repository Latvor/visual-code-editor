from inventory.model import Item, Stock
from orders.api import handle_checkout
from orders.checkout import checkout
from orders.restock import plan_restock


def stocked():
    stock = Stock()
    stock.add(Item("sku-1", "Bracket", 12.0), 100)
    return stock


def test_checkout_takes_the_units_out_of_stock():
    stock = stocked()
    order = checkout([("sku-1", 3, 20.0)], stock)
    assert order["total"] == 60.0
    assert stock.counts["sku-1"] == 97


def test_checkout_discounts_bulk_orders():
    order = checkout([("sku-1", 60, 10.0)], stocked())
    assert order["total"] == 570.0


def test_handle_checkout_refuses_more_than_is_held():
    request = {"lines": [{"sku": "sku-1", "quantity": "500", "price": "1"}], "stock": stocked()}
    assert handle_checkout(request)["status"] == 409


def test_plan_restock_orders_the_shortfall():
    assert plan_restock(stocked(), {"sku-1": [80, 80, 80, 80]}) == {"sku-1": 60}
