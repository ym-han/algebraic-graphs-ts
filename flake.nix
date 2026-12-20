{
  description = "Development environment for algebraic-graphs-ts";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    alga = {
      url = "github:snowleopard/alga/v0.8";
      flake = false;
    };
  };

  outputs =
    { nixpkgs, alga, ... }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];
      forSupportedSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
      packageManager = (builtins.fromJSON (builtins.readFile ./package.json)).packageManager;
    in
    {
      formatter = forSupportedSystems (pkgs: pkgs.nixfmt-tree);

      devShells = forSupportedSystems (
        pkgs:
        let
          pnpm = pkgs.pnpm_12;
          tools =
            assert pkgs.lib.assertMsg (
              packageManager == "pnpm@${pnpm.version}"
            ) "Update package.json's packageManager to pnpm@${pnpm.version} to match Nixpkgs.";
            [
              pkgs.nodejs_24
              pnpm
            ];
        in
        {
          default = pkgs.mkShellNoCC {
            packages = tools;
          };

          oracle = pkgs.mkShellNoCC {
            packages = tools ++ [ pkgs.haskell.compiler.ghc98 ];
            ALGA_DIR = "${alga}";
          };
        }
      );
    };
}
