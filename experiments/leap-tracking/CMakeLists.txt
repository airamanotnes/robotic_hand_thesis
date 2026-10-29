cmake_minimum_required(VERSION 3.20)

project(RoboticHandLeapTracking C)

set(
    LEAP_SDK_ROOT
    "C:/Program Files/Ultraleap/LeapSDK"
)


# ---------------------------------------------------------
# Original finger tracking program
# ---------------------------------------------------------

add_executable(
    FingerTracking
    FingerTracking.c
    ExampleConnection.c
)

target_include_directories(
    FingerTracking PRIVATE
    "${LEAP_SDK_ROOT}/include"
)

target_link_libraries(
    FingerTracking PRIVATE
    "${LEAP_SDK_ROOT}/lib/x64/LeapC.lib"
)

add_custom_command(
    TARGET FingerTracking
    POST_BUILD

    COMMAND
        ${CMAKE_COMMAND}
        -E copy_if_different

        "${LEAP_SDK_ROOT}/lib/x64/LeapC.dll"
        "$<TARGET_FILE_DIR:FingerTracking>"
)


# ---------------------------------------------------------
# Comparison experiment
# ---------------------------------------------------------

add_executable(
    CompareTrackingMethods
    CompareTrackingMethods.c
    ExampleConnection.c
)

target_include_directories(
    CompareTrackingMethods PRIVATE
    "${LEAP_SDK_ROOT}/include"
)

target_link_libraries(
    CompareTrackingMethods PRIVATE
    "${LEAP_SDK_ROOT}/lib/x64/LeapC.lib"
)

add_custom_command(
    TARGET CompareTrackingMethods
    POST_BUILD

    COMMAND
        ${CMAKE_COMMAND}
        -E copy_if_different

        "${LEAP_SDK_ROOT}/lib/x64/LeapC.dll"
        "$<TARGET_FILE_DIR:CompareTrackingMethods>"
)