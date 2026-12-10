#include "nvEncodeAPI.h"
#include <algorithm>
#include <new>

namespace {
struct Encoder {
    HMODULE library = nullptr;
    NV_ENCODE_API_FUNCTION_LIST api = {};
    void *session = nullptr;
    NV_ENC_REGISTERED_PTR registered = nullptr;
    NV_ENC_INPUT_PTR mapped = nullptr;
    NV_ENC_OUTPUT_PTR output = nullptr;
    bool locked = false;
    NV_ENC_CONFIG config = {};
    NV_ENC_INITIALIZE_PARAMS initialization = {};

    void release_frame() {
        if (locked) {
            api.nvEncUnlockBitstream(session, output);
            locked = false;
        }
        if (mapped) {
            api.nvEncUnmapInputResource(session, mapped);
            mapped = nullptr;
        }
    }

    ~Encoder() {
        release_frame();
        if (output) api.nvEncDestroyBitstreamBuffer(session, output);
        if (registered) api.nvEncUnregisterResource(session, registered);
        if (session) api.nvEncDestroyEncoder(session);
        if (library) FreeLibrary(library);
    }
};

void set_rate(NV_ENC_CONFIG &config, uint32_t bitrate, uint32_t fps) {
    auto &rc = config.rcParams;
    rc.rateControlMode = NV_ENC_PARAMS_RC_CBR;
    rc.averageBitRate = bitrate;
    rc.maxBitRate = bitrate;
    rc.vbvBufferSize = bitrate / fps;
    rc.vbvInitialDelay = rc.vbvBufferSize;
    rc.lowDelayKeyFrameScale = 1;
}

NVENCSTATUS open(Encoder &encoder, void *device, void *texture, uint32_t width,
                 uint32_t height, uint32_t fps, uint32_t bitrate) {
    encoder.library = LoadLibraryExW(L"nvEncodeAPI64.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (!encoder.library) return NV_ENC_ERR_NO_ENCODE_DEVICE;
    const auto create = reinterpret_cast<decltype(&NvEncodeAPICreateInstance)>(
        GetProcAddress(encoder.library, "NvEncodeAPICreateInstance"));
    if (!create) return NV_ENC_ERR_NO_ENCODE_DEVICE;
    encoder.api.version = NV_ENCODE_API_FUNCTION_LIST_VER;
    auto status = create(&encoder.api);
    if (status != NV_ENC_SUCCESS) return status;

    NV_ENC_OPEN_ENCODE_SESSION_EX_PARAMS session = {};
    session.version = NV_ENC_OPEN_ENCODE_SESSION_EX_PARAMS_VER;
    session.deviceType = NV_ENC_DEVICE_TYPE_DIRECTX;
    session.device = device;
    session.apiVersion = NVENCAPI_VERSION;
    status = encoder.api.nvEncOpenEncodeSessionEx(&session, &encoder.session);
    if (status != NV_ENC_SUCCESS) return status;

    constexpr auto tuning = NV_ENC_TUNING_INFO_ULTRA_LOW_LATENCY;
    NV_ENC_PRESET_CONFIG preset = {};
    preset.version = NV_ENC_PRESET_CONFIG_VER;
    preset.presetCfg.version = NV_ENC_CONFIG_VER;
    status = encoder.api.nvEncGetEncodePresetConfigEx(
        encoder.session, NV_ENC_CODEC_H264_GUID, NV_ENC_PRESET_P2_GUID, tuning, &preset);
    if (status != NV_ENC_SUCCESS) return status;

    encoder.config = preset.presetCfg;
    encoder.config.profileGUID = NV_ENC_H264_PROFILE_BASELINE_GUID;
    encoder.config.gopLength = NVENC_INFINITE_GOPLENGTH;
    encoder.config.frameIntervalP = 1;
    encoder.config.rcParams.enableLookahead = 0;
    encoder.config.rcParams.enableMinQP = 0;
    encoder.config.rcParams.enableMaxQP = 0;
    encoder.config.rcParams.enableAQ = 0;
    encoder.config.rcParams.enableTemporalAQ = 0;
    encoder.config.rcParams.multiPass = NV_ENC_MULTI_PASS_DISABLED;
    encoder.config.rcParams.enableNonRefP = 1;
    auto &h264 = encoder.config.encodeCodecConfig.h264Config;
    h264.idrPeriod = NVENC_INFINITE_GOPLENGTH;
    h264.repeatSPSPPS = 1;
    h264.entropyCodingMode = NV_ENC_H264_ENTROPY_CODING_MODE_CAVLC;
    h264.h264VUIParameters.videoSignalTypePresentFlag = 1;
    h264.h264VUIParameters.colourDescriptionPresentFlag = 1;
    h264.h264VUIParameters.colourPrimaries = NV_ENC_VUI_COLOR_PRIMARIES_BT709;
    h264.h264VUIParameters.transferCharacteristics = NV_ENC_VUI_TRANSFER_CHARACTERISTIC_BT709;
    h264.h264VUIParameters.colourMatrix = NV_ENC_VUI_MATRIX_COEFFS_BT709;
    set_rate(encoder.config, bitrate, fps);

    auto &init = encoder.initialization;
    init.version = NV_ENC_INITIALIZE_PARAMS_VER;
    init.encodeGUID = NV_ENC_CODEC_H264_GUID;
    init.presetGUID = NV_ENC_PRESET_P2_GUID;
    init.tuningInfo = tuning;
    init.encodeWidth = width;
    init.encodeHeight = height;
    init.darWidth = width;
    init.darHeight = height;
    init.frameRateNum = fps;
    init.frameRateDen = 1;
    init.enablePTD = 1;
    init.encodeConfig = &encoder.config;
    status = encoder.api.nvEncInitializeEncoder(encoder.session, &init);
    if (status != NV_ENC_SUCCESS) return status;

    NV_ENC_REGISTER_RESOURCE resource = {};
    resource.version = NV_ENC_REGISTER_RESOURCE_VER;
    resource.resourceType = NV_ENC_INPUT_RESOURCE_TYPE_DIRECTX;
    resource.resourceToRegister = texture;
    resource.width = width;
    resource.height = height;
    resource.bufferFormat = NV_ENC_BUFFER_FORMAT_NV12;
    resource.bufferUsage = NV_ENC_INPUT_IMAGE;
    status = encoder.api.nvEncRegisterResource(encoder.session, &resource);
    if (status != NV_ENC_SUCCESS) return status;
    encoder.registered = resource.registeredResource;

    NV_ENC_CREATE_BITSTREAM_BUFFER buffer = {};
    buffer.version = NV_ENC_CREATE_BITSTREAM_BUFFER_VER;
    status = encoder.api.nvEncCreateBitstreamBuffer(encoder.session, &buffer);
    if (status == NV_ENC_SUCCESS) encoder.output = buffer.bitstreamBuffer;
    return status;
}
}

extern "C" bool spaceless_nvenc_available() {
    auto library = LoadLibraryExW(L"nvEncodeAPI64.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (!library) return false;
    const bool available = GetProcAddress(library, "NvEncodeAPICreateInstance") != nullptr;
    FreeLibrary(library);
    return available;
}

extern "C" int spaceless_nvenc_open(void *device, void *texture, uint32_t width,
                                   uint32_t height, uint32_t fps, uint32_t bitrate, void **result) {
    auto *encoder = new (std::nothrow) Encoder;
    if (!encoder) return NV_ENC_ERR_OUT_OF_MEMORY;
    const auto status = open(*encoder, device, texture, width, height, fps, bitrate);
    if (status == NV_ENC_SUCCESS) *result = encoder;
    else delete encoder;
    return status;
}

extern "C" int spaceless_nvenc_rate(void *handle, uint32_t fps, uint32_t bitrate) {
    auto &encoder = *static_cast<Encoder *>(handle);
    auto config = encoder.config;
    set_rate(config, bitrate, fps);
    NV_ENC_RECONFIGURE_PARAMS reconfigure = {};
    reconfigure.version = NV_ENC_RECONFIGURE_PARAMS_VER;
    reconfigure.reInitEncodeParams = encoder.initialization;
    reconfigure.reInitEncodeParams.frameRateNum = fps;
    reconfigure.reInitEncodeParams.encodeConfig = &config;
    const auto status = encoder.api.nvEncReconfigureEncoder(encoder.session, &reconfigure);
    if (status == NV_ENC_SUCCESS) {
        encoder.config = config;
        encoder.initialization.frameRateNum = fps;
    }
    return status;
}

extern "C" int spaceless_nvenc_encode(void *handle, uint64_t timestamp, bool keyframe,
                                     const uint8_t **data, uint32_t *length, bool *is_keyframe) {
    auto &encoder = *static_cast<Encoder *>(handle);
    NV_ENC_MAP_INPUT_RESOURCE map = {};
    map.version = NV_ENC_MAP_INPUT_RESOURCE_VER;
    map.registeredResource = encoder.registered;
    auto status = encoder.api.nvEncMapInputResource(encoder.session, &map);
    if (status != NV_ENC_SUCCESS) return status;
    encoder.mapped = map.mappedResource;

    NV_ENC_PIC_PARAMS pic = {};
    pic.version = NV_ENC_PIC_PARAMS_VER;
    pic.inputWidth = encoder.initialization.encodeWidth;
    pic.inputHeight = encoder.initialization.encodeHeight;
    pic.bufferFmt = map.mappedBufferFmt;
    pic.inputBuffer = encoder.mapped;
    pic.outputBitstream = encoder.output;
    pic.pictureStruct = NV_ENC_PIC_STRUCT_FRAME;
    pic.inputTimeStamp = timestamp;
    if (keyframe) pic.encodePicFlags = NV_ENC_PIC_FLAG_FORCEIDR | NV_ENC_PIC_FLAG_OUTPUT_SPSPPS;
    status = encoder.api.nvEncEncodePicture(encoder.session, &pic);
    if (status != NV_ENC_SUCCESS) {
        encoder.release_frame();
        return status;
    }

    NV_ENC_LOCK_BITSTREAM bitstream = {};
    bitstream.version = NV_ENC_LOCK_BITSTREAM_VER;
    bitstream.outputBitstream = encoder.output;
    status = encoder.api.nvEncLockBitstream(encoder.session, &bitstream);
    if (status != NV_ENC_SUCCESS) {
        encoder.release_frame();
        return status;
    }
    encoder.locked = true;
    *data = static_cast<const uint8_t *>(bitstream.bitstreamBufferPtr);
    *length = bitstream.bitstreamSizeInBytes;
    *is_keyframe = bitstream.pictureType == NV_ENC_PIC_TYPE_IDR;
    return NV_ENC_SUCCESS;
}

extern "C" void spaceless_nvenc_release(void *handle) {
    static_cast<Encoder *>(handle)->release_frame();
}

extern "C" void spaceless_nvenc_close(void *handle) {
    delete static_cast<Encoder *>(handle);
}
