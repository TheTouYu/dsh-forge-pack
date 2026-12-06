-- =========================================================
-- icon-256 — 千星奇域图元拟合拼图
-- 由 game-forge qianxing/shapefit 导出 · 图元数: 41 · 原图: 256x256
-- =========================================================
--
-- 使用说明
-- 1. 准备一个客户端图片控件，设为「仅存为模板」；关闭遮罩/羽化/九宫格。
-- 2. 必填：把 IMAGE_PREFAB_ID 改为该模板的「控件模板索引 ID」（不是图片资产 ID）。
--    三个静态图片 100001(矩形)/100002(椭圆)/100003(三角形) 由脚本自动切换。
-- 3. 把本文件作为客户端脚本挂到专用空客户端容器节点，进入运行预览后在 OnStart 绘制。
-- 4. 可选：BASE_SCALE 整体缩放；OFFSET_X / OFFSET_Y 整体平移（Y 向上）。
-- 注意：每个图元创建一个图片子控件；控件数量上限未验证，请真机确认模板可用。
-- =========================================================

-- ====================== 可调参数 ==========================

-- 必填：客户端图片控件模板索引 ID。0 = 未填写（运行时会报错并跳过绘制）。
local IMAGE_PREFAB_ID = 0
local BASE_SCALE = 1 -- 整体缩放倍率
local OFFSET_X = 0 -- 图案整体水平偏移（像素）
local OFFSET_Y = 0 -- 图案整体竖直偏移（像素，Y 向上）
local ROTATION_BIAS = 0 -- 全局附加旋转角（度），一般保持 0

-- 静态图片资产（无需修改）：矩形 / 椭圆 / 三角形
local IMAGE_ID_BY_KIND = {
    rect = 100001,
    ellipse = 100002,
    triangle = 100003,
}

-- ==================== 数据（勿手改） ======================
local IMG_WIDTH = 256
local IMG_HEIGHT = 256

-- 图元记录: { kind, x, y, w, h, rotZ, argb }
--   kind: "rect" | "ellipse" | "triangle"
--   x,y : 图元包围盒中心，容器空间像素；原点 = 图案中心，X 向右、Y 向上
--   w,h : 包围盒宽高（像素）；椭圆按包围盒拉伸
--   rotZ: 绕 Z 轴旋转角（度，逆时针为正）
--   argb: 0xAARRGGBB 颜色（alpha 在最高字节）
local ELEMENTS = {
    { "rect", 0, 0, 256, 256, 0, 0xff233c3f },
    { "ellipse", 0.5, -82.5, 58, 50, 0, 0xe1fdac00 },
    { "ellipse", -3.5, 45.5, 106, 50, 0, 0xa062f6a3 },
    { "ellipse", 0.5, -40.5, 84, 28, 0, 0xb555ff87 },
    { "ellipse", 48.5, 3.5, 28, 84, 0, 0xb43ffe92 },
    { "ellipse", -49.5, 3.5, 28, 78, 0, 0xba3ffc91 },
    { "ellipse", -0.5, -76.5, 32, 60, 0, 0xdaffb000 },
    { "ellipse", 1.5, -94.5, 74, 24, 0, 0xdbf3a801 },
    { "ellipse", 84.5, -93.5, 100, 174, 0, 0xb6080b25 },
    { "ellipse", 97.5, 32.5, 68, 510, 0, 0xca0f1830 },
    { "ellipse", 24.5, 7.5, 28, 60, 0, 0xe10c1124 },
    { "ellipse", -36.5, -27.5, 28, 26, 0, 0xdd3de387 },
    { "ellipse", -78.5, -71.5, 70, 136, 0, 0xad0d1235 },
    { "ellipse", -42.5, -123.5, 510, 40, 0, 0xeb101a2f },
    { "ellipse", -3.5, -7.5, 60, 50, 0, 0xc3070d20 },
    { "ellipse", 39.5, -26.5, 28, 26, 0, 0xd83de287 },
    { "ellipse", -28.5, 15.5, 20, 36, 0, 0xf70d1525 },
    { "ellipse", -30.5, 108.5, 510, 76, 0, 0xb7131d41 },
    { "ellipse", -1.5, 34.5, 44, 28, 0, 0xb6a17e9d },
    { "ellipse", 41.5, -67.5, 42, 46, 0, 0xf1111b30 },
    { "ellipse", -49.5, -66.5, 60, 48, 0, 0xff131f37 },
    { "rect", -78.5, 47.5, 31, 121, 126, 0xdb162241 },
    { "rect", -28.5, -101.5, 6, 22, -85, 0xc7ffb300 },
    { "rect", -11.5, 57.5, 20, 49, -73, 0xc639ec87 },
    { "rect", 3.5, 24.5, 4, 44, 178, 0xbf0b1324 },
    { "rect", 9.5, 31.5, 21, 4, -106, 0xcaf1f0f2 },
    { "rect", 26.5, -95.5, 25, 10, 133, 0xacffb600 },
    { "rect", 36.5, 38.5, 66, 14, -51, 0xef3ce085 },
    { "rect", -101.5, -27.5, 217, 79, 92, 0xc915213d },
    { "rect", -24.5, -34.5, 17, 53, -131, 0x7141f18e },
    { "rect", -4.5, -57.5, 33, 8, 61, 0xbbffb200 },
    { "rect", -35.5, 2.5, 7, 25, 7, 0xde0c1525 },
    { "rect", 49.5, -54.5, 67, 30, 38, 0xff111c31 },
    { "rect", 24.5, -36.5, 39, 22, 28, 0xff3ddc84 },
    { "rect", 16.5, 41.5, 4, 13, -83, 0xffe4ebe9 },
    { "rect", -9.5, 23.5, 14, 7, 180, 0xc6d9d4db },
    { "rect", -47.5, 22.5, 53, 21, -110, 0xbd3de386 },
    { "rect", 21.5, 14.5, 32, 18, -83, 0xff0d1626 },
    { "rect", -12.5, 31.5, 4, 12, -24, 0xdf000415 },
    { "rect", 51.5, 0.5, 23, 32, 172, 0xba3fe287 },
    { "rect", 1.5, 45.5, 32, 4, 2, 0xa7002e23 },
}

-- ===================== 运行时逻辑 =========================
local createdControls = {}
local warnedMissingPrefab = false

local function GetPrefabId()
    local id = IMAGE_PREFAB_ID
    if type(id) == "number" and id > 0 and id % 1 == 0 then
        return id
    end
    if not warnedMissingPrefab then
        warnedMissingPrefab = true
        printerr("[shapefit] 请填写 IMAGE_PREFAB_ID：客户端图片控件模板索引 ID")
    end
    return nil
end

local function DestroyAll()
    for _, control in ipairs(createdControls) do
        pcall(function()
            game.DestroyClientUIControl(control)
        end)
    end
    createdControls = {}
end

local function UnpackARGB(value)
    local a = math.floor(value / 0x1000000) % 256
    local r = math.floor(value / 0x10000) % 256
    local g = math.floor(value / 0x100) % 256
    local b = value % 256
    return r, g, b, a
end

local function DrawElement(parent, item, scale)
    local prefabId = GetPrefabId()
    if prefabId == nil then
        return
    end
    local image = game.InstantiateClientUIControl(prefabId, parent)
    if image == nil then
        return
    end
    image:SetAnchorMin(0.5, 0.5)
    image:SetAnchorMax(0.5, 0.5)
    image:SetPivot(0.5, 0.5)
    image:SetImage(Enum.ImageSource.StaticReference, IMAGE_ID_BY_KIND[item[1]])
    pcall(function()
        image.imageType = Enum.ImageType.Stretch
    end)
    local r, g, b, a = UnpackARGB(item[7])
    image.imageColor = Color.FromRGBA(r, g, b, a)
    image:SetSizeDelta(item[4] * scale, item[5] * scale)
    local rotZ = item[6] + ROTATION_BIAS
    if rotZ ~= 0 then
        image:SetLocalRotation(0, 0, rotZ)
    end
    image:SetAnchoredPosition(item[2] * scale + OFFSET_X, item[3] * scale + OFFSET_Y)
    image:SetAsLastSibling()
    table.insert(createdControls, image)
end

function OnStart()
    DestroyAll()
    local parent = script.object
    if parent == nil then
        printerr("[shapefit] 取不到脚本宿主控件（script.object），图元未创建")
        return
    end
    local scale = BASE_SCALE
    parent:SetAnchorMin(0.5, 0.5)
    parent:SetAnchorMax(0.5, 0.5)
    parent:SetPivot(0.5, 0.5)
    parent:SetSizeDelta(IMG_WIDTH * scale, IMG_HEIGHT * scale)
    for index = 1, #ELEMENTS do
        DrawElement(parent, ELEMENTS[index], scale)
    end
end

function OnDestroy()
    DestroyAll()
end
