# SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/>
# SPDX-License-Identifier: MPL-2.0
{
  description = "Video stopwatch static site and development tools";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs";

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in {
      packages = forAllSystems (pkgs: {
        default = pkgs.buildNpmPackage {
          pname = "video-stopwatch";
          version = "1.0.0";
          src = self;
          nodejs = pkgs.nodejs_24;
          npmDepsHash = "sha256-J1uQ3sSx4RBKaEMPT+1kuYCb6SBg/PQVU/7vTULIXSk=";
          doCheck = true;
          checkPhase = ''
            runHook preCheck
            npm test
            runHook postCheck
          '';
          installPhase = ''
            runHook preInstall
            mkdir -p "$out"
            cp -r dist/. "$out/"
            cp -r LICENSES "$out/"
            cp NOTICE.md "$out/"
            mkdir -p "$out/source"
            cp -r ${self}/. "$out/source/"
            runHook postInstall
          '';
          meta.license = pkgs.lib.licenses.mpl20;
        };
      });

      checks = forAllSystems (pkgs: {
        package = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
        reuse = pkgs.runCommand "video-stopwatch-reuse" { nativeBuildInputs = [ pkgs.reuse ]; } ''
          cd ${self}
          reuse lint
          touch "$out"
        '';
        actionlint = pkgs.runCommand "video-stopwatch-actionlint" { nativeBuildInputs = [ pkgs.actionlint ]; } ''
          cd ${self}
          actionlint .github/workflows/*.yml
          touch "$out"
        '';
      });

      devShells = forAllSystems (pkgs:
        let
          common = {
            packages = with pkgs; [ nodejs_24 reuse actionlint nixfmt ];
            npm_config_cache = self.packages.${pkgs.stdenv.hostPlatform.system}.default.npmDeps;
            npm_config_offline = "true";
            npm_config_logs_max = "0";
            PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";
          };
        in {
          default = pkgs.mkShell common;
        } // pkgs.lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
          browser = pkgs.mkShell (common // {
            packages = common.packages ++ (with pkgs; [ ffmpeg-headless chromium fontconfig dejavu_fonts ]);
            CHROMIUM = pkgs.lib.getExe pkgs.chromium;
            FONTCONFIG_FILE = "${pkgs.makeFontsConf { fontDirectories = [ pkgs.dejavu_fonts ]; }}";
          });
        });
    };
}
