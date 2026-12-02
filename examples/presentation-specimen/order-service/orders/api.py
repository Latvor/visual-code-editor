"""Request handlers for the order endpoints."""

from orders.checkout import checkout


def handle_checkout(request):
    cart = [(line["sku"], int(line["quantity"]), float(line["price"])) for line in request["lines"]]
    try:
        order = checkout(cart, request["stock"])
    except ValueError as error:
        return {"status": 409, "error": str(error)}
    return {"status": 200, "order": order}
