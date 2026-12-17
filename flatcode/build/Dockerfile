# Everything Kilo's own build scripts need, pinned. Nothing is installed on the workstation.
FROM node:24.11.1-bookworm
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends git curl xz-utils python3 ca-certificates >/dev/null && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL https://ziglang.org/download/0.14.0/zig-linux-x86_64-0.14.0.tar.xz -o /tmp/zig.tar.xz \
 && echo "473ec26806133cf4d1918caf1a410f8403a13d979726a9045b421b685031a982  /tmp/zig.tar.xz" | sha256sum --check --status \
 && tar -xJf /tmp/zig.tar.xz -C /opt && rm /tmp/zig.tar.xz && npm i -g --silent bun@1.4.4 @vscode/vsce@4.1.1
ENV PATH=/opt/zig-linux-x86_64-0.14.0:$PATH HOME=/tmp/home CI=1 HUSKY=0
