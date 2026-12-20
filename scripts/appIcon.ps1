<#
.SYNOPSIS
  Draws JaiRA's app icon and writes every copy of it the apps ship.

.DESCRIPTION
  The icon is four task panes on a cream ground, the last one orange: what is being worked on now
  (chosen 2026-12-03 from the icon canvas, idea 46 "Workspace"). Geometry on a 100-unit square:
  ground 0..100 with corner radius 22; panes 28 wide at 20 and 52, corner radius 7.

  Below 64 px the panes are snapped to whole pixels with a gap of at least 2 px, so the four panes
  stay four panes at 16, 24 and 32 px instead of blurring into one block.

  Plain PowerShell, nothing to install: shapes are drawn with signed distances (one sample per pixel,
  anti-aliased), PNGs are written by hand (zlib through DeflateStream), and ICOs hold bitmaps below
  256 px and a PNG at 256.

    powershell -File scripts/appIcon.ps1

  Writes:
    packages/app/icons/icon.png, icon.ico, icon-mac.png   the Electron app (package.mjs, the window)
    packages/client/assets/icon.png                       the phone app (iOS and Android mask it)
    packages/windows/windows/JaiRA/JaiRA.ico, small.ico   the native Windows exe
    packages/windows/windows/JaiRA.Package/Images/*.png   the native Windows package's tiles

  The native Mac app's icon set (packages/macos/macos/JaiRA-macOS/Assets.xcassets/AppIcon.appiconset) is
  icon-mac.png at each size, made on a Mac afterwards: node packages/macos/scripts/icon.mjs
#>
param([string]$Root = (Split-Path -Parent $PSScriptRoot))
$ErrorActionPreference = 'Stop'

$Ground = @(0xF4, 0xF1, 0xEA)
$Pane = @(0x1C, 0x1C, 0x22)
$Accent = @(0xE8, 0x60, 0x3C)

function Get-Geometry([double]$S) {
  if ($S -le 64) {
    $gap = [Math]::Max(2, [Math]::Round($S * 0.04))
    if ((($S - $gap) % 2) -ne 0) { $gap += 1 }
    $tile = [Math]::Round($S * 0.28)
    $margin = ($S - 2 * $tile - $gap) / 2
  } else {
    $gap = $S * 0.04; $tile = $S * 0.28; $margin = $S * 0.2
  }
  return @{ Margin = $margin; Tile = $tile; Gap = $gap; TileR = [Math]::Max(1.0, $S * 0.07); GroundR = $S * 0.22 }
}

# RGBA scanlines (each led by PNG filter byte 0) of a W x H picture with the icon, S px square, at (OX, OY).
# $Square: a ground with square corners, for platforms that cut their own shape (iOS, Android).
function New-IconRaw([int]$W, [int]$H, [double]$S, [double]$OX, [double]$OY, [bool]$Square) {
  $g = Get-Geometry $S
  $stride = $W * 4 + 1
  $raw = New-Object byte[] ($stride * $H)
  $t = $g.Tile; $half = $t / 2; $tr = $g.TileR
  $p0 = $g.Margin; $p1 = $g.Margin + $t + $g.Gap
  $tiles = @(
    @(($OX + $p0 + $half), ($OY + $p0 + $half), $Pane),
    @(($OX + $p1 + $half), ($OY + $p0 + $half), $Pane),
    @(($OX + $p0 + $half), ($OY + $p1 + $half), $Pane),
    @(($OX + $p1 + $half), ($OY + $p1 + $half), $Accent)
  )
  $gcx = $OX + $S / 2; $gcy = $OY + $S / 2; $gh = $S / 2
  $gr = if ($Square) { 0.0 } else { $g.GroundR }
  $x0 = [int][Math]::Max(0, [Math]::Floor($OX)); $x1 = [int][Math]::Min($W - 1, [Math]::Ceiling($OX + $S))
  $y0 = [int][Math]::Max(0, [Math]::Floor($OY)); $y1 = [int][Math]::Min($H - 1, [Math]::Ceiling($OY + $S))
  for ($y = $y0; $y -le $y1; $y++) {
    $py = $y + 0.5
    $row = $y * $stride + 1
    for ($x = $x0; $x -le $x1; $x++) {
      $px = $x + 0.5
      # The ground.
      $ax = [Math]::Abs($px - $gcx) - ($gh - $gr); $ay = [Math]::Abs($py - $gcy) - ($gh - $gr)
      $ox = if ($ax -gt 0) { $ax } else { 0 }; $oy = if ($ay -gt 0) { $ay } else { 0 }
      $in = [Math]::Min([Math]::Max($ax, $ay), 0)
      $a = 0.5 - ([Math]::Sqrt($ox * $ox + $oy * $oy) + $in - $gr)
      if ($a -le 0) { continue }
      if ($a -gt 1) { $a = 1 }
      $r = [double]$Ground[0]; $gg = [double]$Ground[1]; $b = [double]$Ground[2]
      # The panes over it.
      foreach ($tile in $tiles) {
        $cx = $tile[0]; $cy = $tile[1]
        if ([Math]::Abs($px - $cx) -gt $half + 1 -or [Math]::Abs($py - $cy) -gt $half + 1) { continue }
        $ax = [Math]::Abs($px - $cx) - ($half - $tr); $ay = [Math]::Abs($py - $cy) - ($half - $tr)
        $ox = if ($ax -gt 0) { $ax } else { 0 }; $oy = if ($ay -gt 0) { $ay } else { 0 }
        $in = [Math]::Min([Math]::Max($ax, $ay), 0)
        $c = 0.5 - ([Math]::Sqrt($ox * $ox + $oy * $oy) + $in - $tr)
        if ($c -le 0) { continue }
        if ($c -gt 1) { $c = 1 }
        $col = $tile[2]
        $r += ($col[0] - $r) * $c; $gg += ($col[1] - $gg) * $c; $b += ($col[2] - $b) * $c
      }
      $i = $row + $x * 4
      $raw[$i] = [byte][Math]::Round($r); $raw[$i + 1] = [byte][Math]::Round($gg); $raw[$i + 2] = [byte][Math]::Round($b); $raw[$i + 3] = [byte][Math]::Round($a * 255)
    }
  }
  return , $raw
}

$CrcTable = New-Object 'uint32[]' 256
for ($n = 0; $n -lt 256; $n++) {
  [uint32]$c = $n
  # PowerShell reads hex literals past 0x7FFFFFFF as negative int32s, so the polynomial is spelled in decimal.
  for ($k = 0; $k -lt 8; $k++) { if ($c -band 1) { $c = [uint32]([uint32]3988292384 -bxor ($c -shr 1)) } else { $c = [uint32]($c -shr 1) } }
  $CrcTable[$n] = $c
}
function Get-Crc([byte[]]$bytes) {
  [uint32]$c = [uint32]::MaxValue
  foreach ($byte in $bytes) { $c = [uint32]($CrcTable[($c -bxor $byte) -band 0xFF] -bxor ($c -shr 8)) }
  return [uint32]($c -bxor [uint32]::MaxValue)
}
function Get-BigEndian([uint32]$v) { return [byte[]]@((($v -shr 24) -band 0xFF), (($v -shr 16) -band 0xFF), (($v -shr 8) -band 0xFF), ($v -band 0xFF)) }
function Get-Chunk([string]$type, [byte[]]$data) {
  $body = [Text.Encoding]::ASCII.GetBytes($type) + $data
  return (Get-BigEndian $data.Length) + $body + (Get-BigEndian (Get-Crc $body))
}
function Get-Adler([byte[]]$bytes) {
  [long]$a = 1; [long]$b = 0; $n = $bytes.Length; $i = 0
  while ($i -lt $n) {
    $end = [Math]::Min($n, $i + 5552)
    for (; $i -lt $end; $i++) { $a += $bytes[$i]; $b += $a }
    $a %= 65521; $b %= 65521
  }
  return [uint32](($b -shl 16) -bor $a)
}
function ConvertTo-Png([int]$W, [int]$H, [byte[]]$raw) {
  $ms = New-Object IO.MemoryStream
  $ds = New-Object IO.Compression.DeflateStream($ms, [IO.Compression.CompressionMode]::Compress, $true)
  $ds.Write($raw, 0, $raw.Length); $ds.Close()
  $zlib = [byte[]](0x78, 0x9C) + $ms.ToArray() + (Get-BigEndian (Get-Adler $raw))
  $ihdr = (Get-BigEndian $W) + (Get-BigEndian $H) + [byte[]](8, 6, 0, 0, 0)
  $png = [byte[]](0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A) + (Get-Chunk 'IHDR' $ihdr) + (Get-Chunk 'IDAT' $zlib) + (Get-Chunk 'IEND' (New-Object byte[] 0))
  return , [byte[]]$png
}
function Write-Bytes([string]$rel, [byte[]]$bytes) {
  $path = Join-Path $Root $rel
  [IO.Directory]::CreateDirectory((Split-Path -Parent $path)) | Out-Null
  [IO.File]::WriteAllBytes($path, $bytes)
  Write-Host "wrote $rel ($($bytes.Length) bytes)"
}
# The icon on a transparent W x H canvas, S px square and centred (or at OX, OY).
function Get-IconPng([int]$W, [int]$H, [double]$S, [bool]$Square = $false) {
  $ox = [Math]::Round(($W - $S) / 2); $oy = [Math]::Round(($H - $S) / 2)
  return , (ConvertTo-Png $W $H (New-IconRaw $W $H $S $ox $oy $Square))
}
# An ICO image as a bitmap (BITMAPINFOHEADER, 32-bit BGRA bottom-up, then the 1-bit mask): what every
# Windows API reads at every size. PNG inside an ICO is kept for 256 px, where it is the convention.
function ConvertTo-IcoBitmap([int]$S, [byte[]]$raw) {
  $maskRow = [int]([Math]::Floor(($S + 31) / 32) * 4)
  $ms = New-Object IO.MemoryStream
  $w = New-Object IO.BinaryWriter($ms)
  $w.Write([uint32]40); $w.Write([int32]$S); $w.Write([int32](2 * $S)); $w.Write([uint16]1); $w.Write([uint16]32)
  $w.Write([uint32]0); $w.Write([uint32]($S * $S * 4 + $maskRow * $S)); $w.Write([int32]0); $w.Write([int32]0); $w.Write([uint32]0); $w.Write([uint32]0)
  $stride = $S * 4 + 1
  for ($y = $S - 1; $y -ge 0; $y--) {
    for ($x = 0; $x -lt $S; $x++) {
      $i = $y * $stride + 1 + $x * 4
      $w.Write([byte]$raw[$i + 2]); $w.Write([byte]$raw[$i + 1]); $w.Write([byte]$raw[$i]); $w.Write([byte]$raw[$i + 3])
    }
  }
  for ($y = $S - 1; $y -ge 0; $y--) {
    $bits = New-Object byte[] $maskRow
    for ($x = 0; $x -lt $S; $x++) { if ($raw[$y * $stride + 1 + $x * 4 + 3] -eq 0) { $bits[[Math]::Floor($x / 8)] = $bits[[Math]::Floor($x / 8)] -bor (0x80 -shr ($x % 8)) } }
    $w.Write($bits)
  }
  $w.Flush()
  return , $ms.ToArray()
}
function Get-Ico([int[]]$sizes) {
  $images = @(foreach ($s in $sizes) {
      $raw = New-IconRaw $s $s $s 0 0 $false
      if ($s -ge 256) { , (ConvertTo-Png $s $s $raw) } else { , (ConvertTo-IcoBitmap $s $raw) }
    })
  $head = New-Object IO.MemoryStream
  $w = New-Object IO.BinaryWriter($head)
  $w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$sizes.Length)
  $offset = 6 + 16 * $sizes.Length
  for ($k = 0; $k -lt $sizes.Length; $k++) {
    $s = $sizes[$k]; $d = if ($s -ge 256) { 0 } else { $s }
    $w.Write([byte]$d); $w.Write([byte]$d); $w.Write([byte]0); $w.Write([byte]0)
    $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$images[$k].Length); $w.Write([uint32]$offset)
    $offset += $images[$k].Length
  }
  foreach ($img in $images) { $w.Write($img) }
  $w.Flush()
  return , $head.ToArray()
}

# The Electron app: Windows and Linux use the rounded square as it is; macOS wants the body at 824 of
# 1024 with a margin round it, as every app in its Dock has.
$rounded = Get-IconPng 1024 1024 1024
Write-Bytes 'packages/app/icons/icon.png' $rounded
Write-Bytes 'packages/app/icons/icon-mac.png' (Get-IconPng 1024 1024 824)
$ico = Get-Ico @(16, 20, 24, 32, 40, 48, 64, 128, 256)
Write-Bytes 'packages/app/icons/icon.ico' $ico

# The phone app: iOS and Android cut their own shape, so the ground fills the square.
Write-Bytes 'packages/client/assets/icon.png' (Get-IconPng 1024 1024 1024 $true)

# The native Windows app: the exe's icon (JaiRA.rc names small.ico) and the package's tiles.
Write-Bytes 'packages/windows/windows/JaiRA/JaiRA.ico' $ico
Write-Bytes 'packages/windows/windows/JaiRA/small.ico' $ico
$images = 'packages/windows/windows/JaiRA.Package/Images'
Write-Bytes "$images/Square44x44Logo.scale-200.png" (Get-IconPng 88 88 88)
Write-Bytes "$images/Square44x44Logo.targetsize-24_altform-unplated.png" (Get-IconPng 24 24 24)
Write-Bytes "$images/LockScreenLogo.scale-200.png" (Get-IconPng 48 48 48)
Write-Bytes "$images/StoreLogo.png" (Get-IconPng 50 50 50)
Write-Bytes "$images/Square150x150Logo.scale-200.png" (Get-IconPng 300 300 192)
Write-Bytes "$images/Wide310x150Logo.scale-200.png" (Get-IconPng 620 300 192)
Write-Bytes "$images/SplashScreen.scale-200.png" (Get-IconPng 1240 600 320)
