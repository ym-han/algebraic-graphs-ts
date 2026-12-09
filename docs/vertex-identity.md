# Vertex identity

`overlay` and `connect` require the **same comparator function object** on both graphs. They throw a `TypeError` if the functions differ, even if they compare values the same way. Reuse a named order or a partially applied `DirectedGraph.vertex(order)` constructor.

Use brands to catch mixed vertex types at compile time, and define one order per brand. Graphs with the same brand still undergo the comparator check at runtime.

```ts
import { Brand, Order } from 'effect'
import { DirectedGraph } from 'algebraic-graphs-ts'

type Username = Brand.Branded<string, 'Username'>
const Username = Brand.nominal<Username>()
const usernameOrder: Order.Order<Username> = Order.mapInput(Order.String, (name: Username) =>
  name.toLowerCase(),
)

const user = DirectedGraph.vertex(usernameOrder)
user(Username('Ada')).connect(user(Username('ada'))) // one vertex, with a self-loop

// Type error: the right operand has plain string vertices.
// user(Username('Ada')).connect(DirectedGraph.vertex(Order.String)('b'))
```

Use a lawful total order and keep its comparison behavior and any fields it reads stable for the graph's lifetime. Use IDs as vertices when application data is mutable.

`DirectedGraph.mapVertices(graph, (value) => value, anotherOrder)` can merge vertices and create cycles. To recover distinctions an earlier order merged, keep the original `Expr` and reevaluate it.
