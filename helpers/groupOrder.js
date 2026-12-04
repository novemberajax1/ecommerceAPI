export function groupOrders(rows) {
  //created an empt map
  const byId = new Map();

  //iterate through the rows
  for (const row of rows) {
    //look for order
    let order = byId.get(row.oID);

    //if order not found or seen
    //order obj creation
    if (!order) {
      order = {
        orderID: row.oID,
        total: row.oTotal,
        shipping: row.oShipping,
        status: row.oStatus,
        items: [],
      };
      //put the empty order obj in the map
      //add a new element in to the array to be mapped
      byId.set(row.oID, order);
    }
    //push the row's item into the order's items in both cases, found or just created
    order.items.push({
      orderItemID: row.oiID,
      description: row.oiDesc,
      unitPrice: row.oiPrice,
      quantity: row.oiQuant,
      productID: row.oiPid,
      lineSubtotal: row.lineSubtotal,
    });
  }
  //an iterable of array values
  return [...byId.values()];
}
/*Start with an empty Map. For each row, look up the order
by its order id. If it is not found, create the order
object with an empty items array and store it in the Map 
under that id. Then, whether it was found or just created,
push this row's item into that order's items. Finally, 
convert the Map's values to an array for the response. */
