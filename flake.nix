{
  description = "opencode-office: Real-time pixel-art visualization of sessions and agents for OpenCode v2";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs = { self, nixpkgs }:
    let
      systems = [ "aarch64-darwin" "x86_64-darwin" "x86_64-linux" "aarch64-linux" ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system} system);

      atelierSources = {
        aarch64-darwin = {
          url = "https://github.com/marmikshah/atelier/releases/download/v0.3.0/atelier-aarch64-apple-darwin.tar.gz";
          sha256 = "51b376620d715f5b1635cc3f9d8896c630ae1a4d08bff9836f51dd253b9c0662";
        };
        x86_64-darwin = {
          url = "https://github.com/marmikshah/atelier/releases/download/v0.3.0/atelier-x86_64-apple-darwin.tar.gz";
          sha256 = "53358b9547798f966aedc66b1f899270c1a95223507e794fa514950e0aa2779a";
        };
        aarch64-linux = {
          url = "https://github.com/marmikshah/atelier/releases/download/v0.3.0/atelier-aarch64-unknown-linux-musl.tar.gz";
          sha256 = "ad461cf5d49b2f672892fbc298b4eb3ba8dc6f59736839149bb991f8a5e3fcde";
        };
        x86_64-linux = {
          url = "https://github.com/marmikshah/atelier/releases/download/v0.3.0/atelier-x86_64-unknown-linux-musl.tar.gz";
          sha256 = "e003a19787f762c6b3f5138fa86bb5605b524beb0ef3862637f0015b197da73e";
        };
      };
    in
    {
      packages = forAllSystems (pkgs: system: {
        atelier = pkgs.stdenvNoCC.mkDerivation {
          pname = "atelier";
          version = "0.3.0";
          src = pkgs.fetchurl atelierSources.${system};
          sourceRoot = ".";
          installPhase = ''
            mkdir -p $out/bin
            cp atelier $out/bin/atelier
            chmod +x $out/bin/atelier
          '';
        };
      });

      devShells = forAllSystems (pkgs: system: {
        default = pkgs.mkShell {
          packages = [
            pkgs.nodejs_22
            self.packages.${system}.atelier
          ];
        };
      });
    };
}
