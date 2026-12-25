mkdir -p look
(sudo apt-get update && sudo apt-get install -y ffmpeg) > apt.log 2>&1 || tail -5 apt.log
export FTUBE_CHROME=$(which google-chrome || which google-chrome-stable); echo "chrome $FTUBE_CHROME, $(which ffmpeg)"
npm run build > build.log 2>&1; echo "build exit $?"
for round in 1 2 3; do
  npm run store-art -- --only shots 2>&1 | tail -8
  mkdir -p look/$round; cp store/channel.webp store/watch.webp store/search.webp store/phone.webp look/$round/
done
