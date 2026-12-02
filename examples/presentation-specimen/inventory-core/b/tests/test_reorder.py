from inventory.reorder import reorder_quantity, z_score


def test_reorder_quantity_covers_lead_time_demand():
    assert reorder_quantity([10, 10, 10, 10], lead_time=2, service_level=0.95) == 20


def test_reorder_quantity_adds_safety_stock_for_variable_demand():
    steady = reorder_quantity([10, 10, 10, 10], lead_time=2, service_level=0.95)
    varied = reorder_quantity([4, 16, 6, 14], lead_time=2, service_level=0.95)
    assert varied > steady


def test_reorder_quantity_with_no_history_orders_nothing():
    assert reorder_quantity([], lead_time=3, service_level=0.9) == 0


def test_z_score_rises_with_service_level():
    assert z_score(0.9) < z_score(0.99)
