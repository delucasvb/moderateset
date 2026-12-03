default: build

# Linux: dist/Moderateset.AppImage. macOS: Moderateset.app in dist/mac*/.
build:
    scripts/build.sh

# Linux: build, then install the AppImage to ~/.local/bin/moderateset.
install:
    scripts/install.sh

check:
    npm run typecheck
    npm run lint
    npm test
