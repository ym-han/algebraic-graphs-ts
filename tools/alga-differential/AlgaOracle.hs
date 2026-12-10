-- | Reads cases (one @(Expr, kept, table)@ per line on stdin) and prints, per case, one JSON
-- line with what alga's "Algebra.Graph.AdjacencyMap" computes for them.
module Main (main) where

import Data.List (intercalate)
import qualified Data.List.NonEmpty as NonEmpty
import qualified Data.Map.Strict as Map
import qualified Data.Set as Set

import Algebra.Graph.AdjacencyMap
import Algebra.Graph.AdjacencyMap.Algorithm (isAcyclic, topSort)

data Expr = E | V Int | O Expr Expr | C Expr Expr
  deriving (Read)

evaluate :: Expr -> AdjacencyMap Int
evaluate = \case
  E     -> empty
  V x   -> vertex x
  O l r -> overlay (evaluate l) (evaluate r)
  C l r -> connect (evaluate l) (evaluate r)

ints :: [Int] -> String
ints xs = "[" <> intercalate "," (map show xs) <> "]"

topology :: AdjacencyMap Int -> String
topology g =
  "{\"vertices\":" <> ints (vertexList g)
    <> ",\"edges\":[" <> intercalate "," [ints [a, b] | (a, b) <- edgeList g] <> "]}"

-- | One neighbour list per vertex, in 'vertexList' order.
neighbours :: (Int -> AdjacencyMap Int -> Set.Set Int) -> AdjacencyMap Int -> String
neighbours f g = "[" <> intercalate "," [ints (Set.toAscList (f v g)) | v <- vertexList g] <> "]"

oracle :: (Expr, [Int], [(Int, Int)]) -> String
oracle (expr, kept, table) =
  "{\"graph\":" <> topology g
    <> ",\"postSet\":" <> neighbours postSet g
    <> ",\"preSet\":" <> neighbours preSet g
    <> ",\"transpose\":" <> topology (transpose g)
    <> ",\"induce\":" <> topology (induce (`Set.member` Set.fromList kept) g)
    <> ",\"gmap\":" <> topology (gmap (Map.fromList table Map.!) g)
    <> ",\"acyclic\":" <> (if isAcyclic g then "true" else "false")
    <> ",\"topSort\":" <> sorted (topSort g)
    <> "}"
  where
    g = evaluate expr
    sorted = \case
      Right order -> "{\"order\":" <> ints order <> "}"
      Left cycle  -> "{\"cycle\":" <> ints (NonEmpty.toList cycle) <> "}"

main :: IO ()
main = interact (unlines . map (oracle . read) . lines)
