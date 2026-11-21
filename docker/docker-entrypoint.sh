#!/bin/sh
# 前端容器入口：把站点配置里的上游占位符替换成运行时上游（nginx 不读环境变量；
# helm 交付走 ConfigMap 整份渲染不经此路径）。compose 侧 BQ_UPSTREAM=服务名。
set -e
CONF=/etc/nginx/conf.d/default.conf
sed -i "s/__BQ_UPSTREAM__/${BQ_UPSTREAM:-bianque}/g" "$CONF"
exec "$@"
