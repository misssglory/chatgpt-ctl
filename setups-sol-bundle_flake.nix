# flake.nix # 07:47:36 08.07.2026
{
  description = "Bundle workspace for setups projects";

  inputs = {
    self.submodules = true;
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs = { self, nixpkgs, ... }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; };

      sdkPkg = "setups-sol-sdk";
      timeseriesPkg = "mintquote-timeseries";
      viewerDir = "viewer-egui";
      viewerPkg = "viewer";

      python_env = pkgs.python314.withPackages (ps: with ps; [
        lightgbm
        numpy
        pandas
        scikit-learn
      ]);

      runtimeLibs = with pkgs; [
        wayland
        libxkbcommon
        libGL
        vulkan-loader
        xorg.libX11
        xorg.libXcursor
        xorg.libXi
        xorg.libXrandr
        xorg.libXinerama
        xorg.libXext
      ];

      runtimeLibPath = pkgs.lib.makeLibraryPath runtimeLibs;

      sdkBuildArgs = "--release --manifest-path ${sdkPkg}/Cargo.toml --target-dir target";
      timeseriesBuildArgs = "--release --manifest-path ${timeseriesPkg}/Cargo.toml --target-dir target";
      sdkBin = "target/release/${sdkPkg}";
      timeseriesBin = "target/release/${timeseriesPkg}";

      buildSdk = pkgs.writeShellApplication {
        name = "build-sdk";
        runtimeInputs = [
          pkgs.cargo
          pkgs.rustc
          pkgs.pkg-config
          pkgs.openssl
          python_env
        ];
        text = ''
          export OPENSSL_DIR="${pkgs.openssl.dev}"
          export OPENSSL_LIB_DIR="${pkgs.openssl.out}/lib"
          export OPENSSL_INCLUDE_DIR="${pkgs.openssl.dev}/include"
          export PKG_CONFIG_PATH="${pkgs.openssl.dev}/lib/pkgconfig"
          export PKG_CONFIG_ALLOW_SYSTEM_CFLAGS=1

          cd ./
          echo "📦 Building ${sdkPkg} from workspace root $(pwd)..."
          cargo build ${sdkBuildArgs}
        '';
      };

      runSdk = pkgs.writeShellApplication {
        name = "run-sdk";
        runtimeInputs = [
          pkgs.cargo
          pkgs.rustc
          pkgs.pkg-config
          pkgs.openssl
          pkgs.proxychains-ng
          python_env
        ];
        text = ''
          export OPENSSL_DIR="${pkgs.openssl.dev}"
          export OPENSSL_LIB_DIR="${pkgs.openssl.out}/lib"
          export OPENSSL_INCLUDE_DIR="${pkgs.openssl.dev}/include"
          export PKG_CONFIG_PATH="${pkgs.openssl.dev}/lib/pkgconfig"
          export PKG_CONFIG_ALLOW_SYSTEM_CFLAGS=1

          cd ./

          BIN="${sdkBin}"
          if [ ! -f "$BIN" ]; then
            echo "📦 Binary not found, building first..."
            cargo build ${sdkBuildArgs}
          fi

          echo "🐍 Python: $(command -v python3)"
          python3 -c "import lightgbm; import numpy; print('lightgbm ok')"

          echo "🚀 Running ${sdkPkg} with proxychains4 from workspace root..."
          exec proxychains4 "$BIN" "$@"
        '';
      };

      runSdkDirect = pkgs.writeShellApplication {
        name = "rund";
        runtimeInputs = [
          pkgs.cargo
          pkgs.rustc
          pkgs.pkg-config
          pkgs.openssl
          python_env
        ];
        text = ''
          export OPENSSL_DIR="${pkgs.openssl.dev}"
          export OPENSSL_LIB_DIR="${pkgs.openssl.out}/lib"
          export OPENSSL_INCLUDE_DIR="${pkgs.openssl.dev}/include"
          export PKG_CONFIG_PATH="${pkgs.openssl.dev}/lib/pkgconfig"
          export PKG_CONFIG_ALLOW_SYSTEM_CFLAGS=1

          cd ./

          TS_BIN="${timeseriesBin}"
          if [ ! -f "$TS_BIN" ]; then
            echo "📦 Timeseries binary not found, building first..."
            cargo build ${timeseriesBuildArgs}
          fi

          BIN="${sdkBin}"
          if [ ! -f "$BIN" ]; then
            echo "📦 SDK binary not found, building first..."
            cargo build ${sdkBuildArgs}
          fi

          echo "🐍 Python: $(command -v python3)"
          python3 -c "import lightgbm; import numpy; print('lightgbm ok')"

          echo "🧾 Starting ${timeseriesPkg} on 127.0.0.1:7000..."
          (cd ${timeseriesPkg} && "../$TS_BIN" --transport quic) &
          TS_PID=$!
          trap 'kill "$TS_PID" 2>/dev/null || true' EXIT INT TERM
          sleep 0.5

          echo "🚀 Running ${sdkPkg} directly from workspace root..."
          "$BIN" "$@"
        '';
      };

      buildViewer = pkgs.rustPlatform.buildRustPackage {
        pname = viewerPkg;
        version = "0.1.0";
        src = ./.;
        cargoLock.lockFile = ./Cargo.lock;
        buildAndTestSubdir = viewerDir;
        cargoBuildFlags = [ "-p" viewerPkg "--bin" viewerPkg ];
        cargoTestFlags = [ "-p" viewerPkg "--bin" viewerPkg ];

        nativeBuildInputs = [
          pkgs.pkg-config
          pkgs.makeWrapper
        ];

        buildInputs = runtimeLibs ++ [
          pkgs.openssl
        ];

        OPENSSL_DIR = "${pkgs.openssl.dev}";
        OPENSSL_LIB_DIR = "${pkgs.openssl.out}/lib";
        OPENSSL_INCLUDE_DIR = "${pkgs.openssl.dev}/include";
        PKG_CONFIG_PATH = "${pkgs.openssl.dev}/lib/pkgconfig";
        PKG_CONFIG_ALLOW_SYSTEM_CFLAGS = "1";

        postInstall = ''
          wrapProgram $out/bin/${viewerPkg} \
            --set LD_LIBRARY_PATH "${runtimeLibPath}" \
            --set-default WINIT_UNIX_BACKEND x11
        '';
      };

      runViewer = pkgs.writeShellApplication {
        name = "viewer-dev";
        runtimeInputs = [
          pkgs.cargo
          pkgs.rustc
          pkgs.pkg-config
          pkgs.openssl
          python_env
        ] ++ runtimeLibs;
        text = ''
          export OPENSSL_DIR="${pkgs.openssl.dev}"
          export OPENSSL_LIB_DIR="${pkgs.openssl.out}/lib"
          export OPENSSL_INCLUDE_DIR="${pkgs.openssl.dev}/include"
          export PKG_CONFIG_PATH="${pkgs.openssl.dev}/lib/pkgconfig"
          export PKG_CONFIG_ALLOW_SYSTEM_CFLAGS=1
          export LD_LIBRARY_PATH="${runtimeLibPath}:$LD_LIBRARY_PATH"
          export WINIT_UNIX_BACKEND="''${WINIT_UNIX_BACKEND:-x11}"

          cd ./

          echo "🖥️ Running ${viewerPkg} from workspace root $(pwd)..."
          exec cargo run --release -p ${viewerPkg} --bin ${viewerPkg} -- "$@"
        '';
      };
    in {
      devShells.${system}.default = pkgs.mkShell {
        packages = [
          pkgs.pkg-config
          pkgs.openssl
          pkgs.cargo
          pkgs.rustc
          pkgs.rust-analyzer
          pkgs.rustfmt
          pkgs.clippy
          pkgs.vscodium
          pkgs.proxychains-ng
          pkgs.git
          pkgs.gdb
          python_env
        ] ++ runtimeLibs;

        RUST_SRC_PATH = "${pkgs.rustPlatform.rustLibSrc}";
        OPENSSL_DIR = "${pkgs.openssl.dev}";
        OPENSSL_LIB_DIR = "${pkgs.openssl.out}/lib";
        OPENSSL_INCLUDE_DIR = "${pkgs.openssl.dev}/include";
        PKG_CONFIG_PATH = "${pkgs.openssl.dev}/lib/pkgconfig";
        PKG_CONFIG_ALLOW_SYSTEM_CFLAGS = "1";
        LD_LIBRARY_PATH = runtimeLibPath;

        shellHook = ''
          export PROJECT_ROOT="$(pwd)"
          export SDK_PKG="${sdkPkg}"
          export VIEWER_PKG="${viewerPkg}"
          export WINIT_UNIX_BACKEND="''${WINIT_UNIX_BACKEND:-x11}"
          export LD_LIBRARY_PATH="${runtimeLibPath}:$LD_LIBRARY_PATH"

          echo "🐍 Python: $(command -v python3)"
          python3 --version
          python3 -c "import lightgbm; import numpy; print('lightgbm ok')"

          build_sdk() {
            cd "$PROJECT_ROOT"
            echo "📦 Building $SDK_PKG from workspace root $(pwd)..."
            cargo build --release --manifest-path "$SDK_PKG/Cargo.toml" --target-dir target
          }

          build_viewer() {
            cd "$PROJECT_ROOT"
            echo "📦 Building $VIEWER_PKG from workspace root $(pwd)..."
            cargo build --release -p "$VIEWER_PKG"
          }

          run() {
            cd "$PROJECT_ROOT"
            local bin="target/release/$SDK_PKG"
            cargo build --release --manifest-path "$SDK_PKG/Cargo.toml" --target-dir target || return 1
            echo "🚀 Running $SDK_PKG with proxychains4..."
            "$bin" "$@"
          }

          rund() {
            cd "$PROJECT_ROOT"
            local ts_pkg="${timeseriesPkg}"
            local ts_bin="target/release/$ts_pkg"
            cargo build --release --manifest-path "$ts_pkg/Cargo.toml" --target-dir target || return 1
            local bin="target/release/$SDK_PKG"
            cargo build --release --manifest-path "$SDK_PKG/Cargo.toml" --target-dir target || return 1
            echo "🧾 Starting $ts_pkg on 127.0.0.1:7000..."
            (cd "$PROJECT_ROOT/$ts_pkg" && "$PROJECT_ROOT/$ts_bin" --transport quic) &
            local ts_pid=$!
            trap 'kill "$ts_pid" 2>/dev/null || true' RETURN INT TERM
            sleep 0.5
            echo "🚀 Running $SDK_PKG directly..."
            "$bin" "$@"
          }

          run-fast() {
            cd "$PROJECT_ROOT"
            local bin="target/release/$SDK_PKG"
            if [ -f "$bin" ]; then
              echo "🚀 Running $SDK_PKG with proxychains4..."
              proxychains4 "$bin" "$@"
            else
              echo "❌ Binary not found at $bin"
              echo "💡 Build first with: rebuild"
              return 1
            fi
          }

          run_app_bg() {
            cd "$PROJECT_ROOT"
            local bin="target/release/$SDK_PKG"
            if [ ! -f "$bin" ]; then
              echo "📦 Binary not found, building first..."
              cargo build --release --manifest-path "$SDK_PKG/Cargo.toml" --target-dir target || return 1
            fi
            echo "🚀 Starting $SDK_PKG in background..."
            nohup proxychains4 "$bin" > "$PROJECT_ROOT/$SDK_PKG.log" 2>&1 &
            echo "✅ Process started with PID: $!"
            echo "💡 To stop: kill $!"
            echo "💡 To view logs: tail -f $PROJECT_ROOT/$SDK_PKG.log"
          }

          runv() {
            cd "$PROJECT_ROOT"
            echo "🖥️ Running $VIEWER_PKG from workspace root..."
            cargo run --release -p "$VIEWER_PKG" --bin "$VIEWER_PKG" -- "$@"
          }

          runv-fast() {
            cd "$PROJECT_ROOT"
            local bin="target/release/$VIEWER_PKG"
            if [ -f "$bin" ]; then
              echo "🖥️ Running $VIEWER_PKG binary..."
              "$bin" "$@"
            else
              echo "❌ Viewer binary not found at $bin"
              echo "💡 Build first with: build_viewer"
              return 1
            fi
          }

          kill_app() {
            pkill -f "$SDK_PKG" && echo "✅ Application stopped" || echo "❌ No running process found"
          }

          rebuild() {
            cd "$PROJECT_ROOT"
            echo "📦 Rebuilding $SDK_PKG..."
            cargo build --release --manifest-path "$SDK_PKG/Cargo.toml" --target-dir target
            echo "✅ Build complete"
          }

          clean_rebuild() {
            cd "$PROJECT_ROOT"
            echo "🧹 Cleaning workspace..."
            cargo clean
            echo "📦 Rebuilding $SDK_PKG..."
            cargo build --release --manifest-path "$SDK_PKG/Cargo.toml" --target-dir target
            echo "✅ Clean rebuild complete"
          }

          echo "🔧 Entered development shell"
          echo "📁 Current directory: $(pwd)"
          echo "📁 Workspace root: $PROJECT_ROOT"
          echo ""
          echo "Available commands:"
          echo "  run            - Run setups-sol-sdk through proxychains4"
          echo "  rund           - Run mintquote-timeseries on 127.0.0.1:7000, then setups-sol-sdk directly"
          echo "  run-fast       - Run setups-sol-sdk without rebuilding"
          echo "  run_app_bg     - Run setups-sol-sdk in background with logging"
          echo "  kill_app       - Stop setups-sol-sdk background process"
          echo "  rebuild        - Rebuild setups-sol-sdk"
          echo "  clean_rebuild  - Clean workspace and rebuild setups-sol-sdk"
          echo "  build_viewer   - Build viewer"
          echo "  runv                        - Run viewer using config autodiscovery"
          echo "  runv -- 127.0.0.1:2837 localhost"
          echo "                             - Run viewer with explicit CLI addr and server name"
          echo "  nix run .#viewer -- 127.0.0.1:2837 localhost"
          echo "                             - Run viewer app from flake with explicit args"
          echo "  runv-fast      - Run viewer binary directly"
          echo ""
        '';
      };

      packages.${system} = {
        build-sdk = buildSdk;
        run-sdk = runSdk;
        run-sdk-direct = runSdkDirect;
        run = runSdk;
        rund = runSdkDirect;
        build-viewer = buildViewer;
        runv = runViewer;
        viewer = buildViewer;
        viewer-dev = runViewer;
      };

      apps.${system} = {
        build-sdk = {
          type = "app";
          program = "${buildSdk}/bin/build-sdk";
        };

        run-sdk = {
          type = "app";
          program = "${runSdk}/bin/run-sdk";
        };

        run = {
          type = "app";
          program = "${runSdk}/bin/run-sdk";
        };

        run-sdk-direct = {
          type = "app";
          program = "${runSdkDirect}/bin/rund";
        };

        rund = {
          type = "app";
          program = "${runSdkDirect}/bin/rund";
        };

        runv = {
          type = "app";
          program = "${runViewer}/bin/viewer-dev";
        };

        viewer-dev = {
          type = "app";
          program = "${runViewer}/bin/viewer-dev";
        };

        viewer = {
          type = "app";
          program = "${buildViewer}/bin/${viewerPkg}";
        };
      };
    };
}
